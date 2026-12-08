import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createFakeSigner, createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { upsertSource } from '../src/services/sources/source-service.js';

/**
 * `Subscription.deliverySource` records *how* editions arrive, which
 * `provisionState` deliberately does not say.
 *
 * The distinction is not cosmetic. Measured across an 80-of-245 sample of the
 * seed catalog on 2026-08-20: Substack and Ghost feeds carry full text (median
 * ~22 KB/item) while `custom` publishers — 63% of the catalog — median ~2.9 KB.
 * So an ACTIVE subscription reading from RSS may be delivering an excerpt of
 * what the email would carry, and ACTIVE alone cannot express that.
 *
 * `decideProvisioning` has always computed this as `via`; the manager discarded
 * it. These tests exist because the value is unreconstructable after the fact —
 * a subscription provisioned without it can never be told apart later.
 */

const SESSION_COOKIE = 'flimsi_session';

const FEED_XML = `<?xml version="1.0"?>
<rss version="2.0"><channel><title>Has Feed</title>
<item><title>An edition</title><link>https://has-feed.example.com/p/1</link>
<guid>https://has-feed.example.com/p/1</guid>
<pubDate>Wed, 10 Jun 2026 10:00:00 GMT</pubDate>
<description>Readable body.</description></item>
</channel></rss>`;

const feedFetch = vi.fn(async (input: RequestInfo | URL) => {
  const url = typeof input === 'string' ? input : input.toString();
  if (url.includes('has-feed')) {
    return new Response(FEED_XML, {
      status: 200,
      headers: { 'content-type': 'application/rss+xml' },
    });
  }
  return new Response('', { status: 404 });
}) as unknown as typeof fetch;

async function registerAndLogin(
  app: FastifyInstance,
  email: string,
): Promise<{ userId: string; cookie: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: { email, password: 'strong-pw-1234' },
  });
  if (res.statusCode !== 201) throw new Error(`register failed: ${res.statusCode} ${res.body}`);
  const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE)?.value;
  if (!cookie) throw new Error('no session cookie');
  return { userId: (res.json() as { user: { id: string } }).user.id, cookie };
}

describe('Subscription.deliverySource', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({
      prisma,
      signer: createFakeSigner(),
      seedFetch: feedFetch,
      seedDnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
    });
  });

  afterAll(async () => {
    await app?.close();
    await teardownTestDb();
  });

  async function subscribeTo(domain: string, name: string, cookie: string): Promise<string> {
    const source = await upsertSource({ prisma }, { domain, name, category: 'tech' });
    const res = await app.inject({
      method: 'POST',
      url: `/sources/${source.id}/subscribe`,
      cookies: { [SESSION_COOKIE]: cookie },
      payload: {},
    });
    expect(res.statusCode).toBe(201);
    return source.id;
  }

  it('records RSS when the feed is what made the subscription active', async () => {
    const { userId } = await subscribeAs('ds-rss@example.com', 'has-feed-rss.example.com');

    const sub = await prisma.subscription.findFirstOrThrow({
      where: { userId },
      select: { provisionState: true, deliverySource: true, deliverySourceInferred: true },
    });

    expect(sub.provisionState).toBe('ACTIVE');
    expect(sub.deliverySource).toBe('RSS');
    // Watched by the manager as it happened, so it is an observation.
    expect(sub.deliverySourceInferred).toBe(false);
  });

  it('leaves the source UNKNOWN when nothing is being delivered', async () => {
    // No feed at this domain and no provider signup is reachable in tests, so
    // the subscription cannot be ACTIVE — and an inactive subscription has no
    // delivery source to record. UNKNOWN here is the honest answer rather than
    // a default standing in for one.
    const { userId } = await subscribeAs('ds-nofeed@example.com', 'no-feed.example.com');

    const sub = await prisma.subscription.findFirstOrThrow({
      where: { userId },
      select: { provisionState: true, deliverySource: true },
    });

    expect(sub.provisionState).not.toBe('ACTIVE');
    expect(sub.deliverySource).toBe('UNKNOWN');
  });

  it('does not downgrade an observed PUBLISHER to RSS on a re-subscribe', async () => {
    // The regression this guards: `deliverySource` rides the same "only write
    // when the state actually moved" guard as `provisionDetail`. Without it, a
    // subscription the publisher had confirmed would be quietly rewritten to
    // RSS by any later re-subscribe whose feed happened to seed — losing the
    // better provenance to a run that changed nothing.
    const { userId, cookie } = await subscribeAs(
      'ds-nodowngrade@example.com',
      'has-feed-keep.example.com',
    );

    const before = await prisma.subscription.findFirstOrThrow({ where: { userId } });
    await prisma.subscription.update({
      where: { id: before.id },
      data: { deliverySource: 'PUBLISHER', deliverySourceInferred: false },
    });

    const source = await upsertSource(
      { prisma },
      { domain: 'has-feed-keep.example.com', name: 'has-feed-keep', category: 'tech' },
    );
    const again = await app.inject({
      method: 'POST',
      url: `/sources/${source.id}/subscribe`,
      cookies: { [SESSION_COOKIE]: cookie },
      payload: {},
    });
    expect(again.statusCode).toBe(201);

    const after = await prisma.subscription.findUniqueOrThrow({
      where: { id: before.id },
      select: { deliverySource: true },
    });
    expect(after.deliverySource).toBe('PUBLISHER');
  });

  it('puts the source on the wire, so a client can tell the two ACTIVEs apart', async () => {
    // The column has been persisted since #393 and read by nothing. A row that
    // records provenance the client never receives is provenance nobody has.
    const { cookie } = await subscribeAs('ds-wire@example.com', 'has-feed-wire.example.com');

    const res = await app.inject({
      method: 'GET',
      url: '/subscriptions',
      cookies: { [SESSION_COOKIE]: cookie },
    });
    expect(res.statusCode).toBe(200);

    const { subscriptions } = res.json() as {
      subscriptions: Array<{
        deliverySource: string;
        deliverySourceInferred: boolean;
        publisherSignupUrl: string | null;
      }>;
    };
    expect(subscriptions).toHaveLength(1);
    expect(subscriptions[0]!.deliverySource).toBe('RSS');
    expect(subscriptions[0]!.deliverySourceInferred).toBe(false);

    // The alias is the user's hidden identity and must not ride along with the
    // fields added beside it. `subscription-email-privacy.test.ts` is the broad
    // guard; this pins the endpoint this change actually widened.
    expect(res.body).not.toContain('ingestAddress');
    expect(res.body).not.toContain('@in.');
  });

  /**
   * Each case gets its **own** publication domain, and that is load-bearing.
   *
   * `contentHash` is `sha256(senderId + ':' + guid)` — global, not per-user — so
   * the second subscriber to a given publication seeds zero issues (the rows
   * already exist) and `decideProvisioning` sees `seededIssues: 0`. Sharing one
   * fixture domain across cases would silently hand every case after the first
   * a FAILED subscription and test nothing it claims to.
   */
  async function subscribeAs(
    email: string,
    domain: string,
  ): Promise<{ userId: string; cookie: string }> {
    const who = await registerAndLogin(app, email);
    await subscribeTo(domain, domain.split('.')[0] ?? domain, who.cookie);
    return who;
  }
});
