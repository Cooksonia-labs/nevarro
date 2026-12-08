import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createFakeSigner, createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';

const SESSION_COOKIE = 'flimsi_session';

async function registerAndLogin(
  app: FastifyInstance,
  email: string,
): Promise<{ userId: string; cookie: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: { email, password: 'strong-pw-1234' },
  });
  if (res.statusCode !== 201) {
    throw new Error(`register failed for ${email}: ${res.statusCode} ${res.body}`);
  }
  const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE)?.value;
  if (!cookie) throw new Error('no session cookie');
  const body = res.json() as { user: { id: string } };
  return { userId: body.user.id, cookie };
}

const FEED_XML = `<?xml version="1.0"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <title>The Diff</title>
    <item>
      <title>Capital intensity is back</title>
      <link>https://thediff.co/p/capital</link>
      <guid>https://thediff.co/p/capital</guid>
      <pubDate>Wed, 10 Jun 2026 10:00:00 GMT</pubDate>
      <content:encoded><![CDATA[<p>A long readable essay about capital.</p>]]></content:encoded>
    </item>
    <item>
      <title>Network effects, revisited</title>
      <link>https://thediff.co/p/network</link>
      <guid>https://thediff.co/p/network</guid>
      <pubDate>Mon, 08 Jun 2026 10:00:00 GMT</pubDate>
      <content:encoded><![CDATA[<p>Another readable essay.</p>]]></content:encoded>
    </item>
  </channel>
</rss>`;

/**
 * A fetch impl that serves the feed for any URL except those marked "no-feed".
 * Issues are global-per-sender (deduped by content_hash like real ingestion),
 * so each test uses its own domain to stay independent of seeding order.
 */
function feedFetch(xml: string): typeof fetch {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('no-feed')) return new Response('', { status: 404 });
    return new Response(xml, { status: 200, headers: { 'content-type': 'application/rss+xml' } });
  }) as unknown as typeof fetch;
}

/** A newsletter payload rooted at a per-test domain (independent seeding). */
function newsletterAt(domain: string) {
  return {
    newsletterId: domain,
    name: 'The Diff',
    domain,
    signupUrl: `https://${domain}/`,
    category: 'finance',
  };
}

const NEWSLETTER = newsletterAt('thediff.co');

describe('POST /subscriptions/subscribe — seeding behaviour', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;
  let signer: ReturnType<typeof createFakeSigner>;

  beforeAll(async () => {
    prisma = await setupTestDb();
    signer = createFakeSigner();
    // The SSRF guard resolves feed hosts; test domains (.example / thediff.co)
    // shouldn't depend on real DNS, so inject a resolver returning a public IP.
    const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];
    app = await createTestServer({
      prisma,
      signer,
      seedFetch: feedFetch(FEED_XML),
      seedDnsLookup: publicLookup,
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  beforeEach(() => {
    signer.calls.length = 0;
  });

  it('creates a real subscription and seeds readable issues from the feed', async () => {
    const { userId, cookie } = await registerAndLogin(app, 'diff-reader@example.com');

    const res = await app.inject({
      method: 'POST',
      url: '/subscriptions/subscribe',
      cookies: { [SESSION_COOKIE]: cookie },
      payload: NEWSLETTER,
    });

    expect(res.statusCode).toBe(201);
    const body = res.json() as { subscriptionId: string; issuesSeeded: number };
    expect(body.issuesSeeded).toBe(2);

    // A real Prisma subscription now exists for the user. `senderId` is no longer
    // on the wire — the provisioned response describes the subscription, not the
    // internals of the seed — so read it from the row.
    const sub = await prisma.subscription.findUnique({ where: { id: body.subscriptionId } });
    expect(sub?.userId).toBe(userId);
    expect(sub?.senderId).toBeTruthy();

    // Sanitized HTML was uploaded to storage (raw + sanitized per issue).
    expect(signer.calls.length).toBe(4);
    expect(signer.calls.some((c) => c.body.includes('readable essay'))).toBe(true);
  });

  it('makes the seeded issues show up in the inbox', async () => {
    const { cookie } = await registerAndLogin(app, 'inbox-check@example.com');

    await app.inject({
      method: 'POST',
      url: '/subscriptions/subscribe',
      cookies: { [SESSION_COOKIE]: cookie },
      payload: newsletterAt('theinbox.example'),
    });

    const res = await app.inject({
      method: 'GET',
      url: '/issues',
      cookies: { [SESSION_COOKIE]: cookie },
    });
    expect(res.statusCode).toBe(200);
    const { items } = res.json() as { items: Array<{ subject: string }> };
    const subjects = items.map((i) => i.subject);
    expect(subjects).toContain('Capital intensity is back');
    expect(subjects).toContain('Network effects, revisited');
  });

  it('is idempotent — re-subscribing seeds no duplicate issues', async () => {
    const { cookie } = await registerAndLogin(app, 'twice@example.com');
    const payload = newsletterAt('idempotent.example');

    const first = await app.inject({
      method: 'POST',
      url: '/subscriptions/subscribe',
      cookies: { [SESSION_COOKIE]: cookie },
      payload,
    });
    expect((first.json() as { issuesSeeded: number }).issuesSeeded).toBe(2);

    const second = await app.inject({
      method: 'POST',
      url: '/subscriptions/subscribe',
      cookies: { [SESSION_COOKIE]: cookie },
      payload,
    });
    expect((second.json() as { issuesSeeded: number }).issuesSeeded).toBe(0);
  });

  it('still creates the subscription when no feed is found (graceful)', async () => {
    const { userId, cookie } = await registerAndLogin(app, 'nofeed@example.com');

    const res = await app.inject({
      method: 'POST',
      url: '/subscriptions/subscribe',
      cookies: { [SESSION_COOKIE]: cookie },
      payload: {
        newsletterId: 'no-feed.example',
        name: 'No Feed Here',
        domain: 'no-feed.example',
      },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json() as { subscriptionId: string; issuesSeeded: number };
    expect(body.issuesSeeded).toBe(0);
    const sub = await prisma.subscription.findUnique({ where: { id: body.subscriptionId } });
    expect(sub?.userId).toBe(userId);
  });

  it('requires authentication', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/subscriptions/subscribe',
      payload: NEWSLETTER,
    });
    expect(res.statusCode).toBe(401);
  });
});

describe('POST /subscriptions/subscribe — SSRF guard', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeAll(async () => {
    prisma = await setupTestDb();
    fetchSpy = vi.fn(async () => new Response('<rss></rss>', { status: 200 }));
    // NB: no seedDnsLookup override here — the real SSRF guard runs and must
    // reject the internal host *before* the fetch impl is ever invoked.
    app = await createTestServer({
      prisma,
      signer: createFakeSigner(),
      seedFetch: fetchSpy as unknown as typeof fetch,
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  it('never fetches a feed URL pointed at cloud-metadata / internal hosts', async () => {
    const { cookie } = await registerAndLogin(app, 'attacker@example.com');

    const res = await app.inject({
      method: 'POST',
      url: '/subscriptions/subscribe',
      cookies: { [SESSION_COOKIE]: cookie },
      payload: {
        newsletterId: 'evil',
        name: 'Evil',
        domain: 'evil.test',
        feedUrl: 'https://169.254.169.254/latest/meta-data/iam/security-credentials/',
      },
    });

    // Subscription still succeeds (graceful), but nothing was fetched/seeded.
    expect(res.statusCode).toBe(201);
    expect((res.json() as { issuesSeeded: number }).issuesSeeded).toBe(0);
    // The blocked metadata URL must never reach the network layer.
    for (const call of fetchSpy.mock.calls) {
      expect(String(call[0])).not.toContain('169.254.169.254');
    }
  });
});
