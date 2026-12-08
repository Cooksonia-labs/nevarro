import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createFakeSigner, createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { upsertSource } from '../src/services/sources/source-service.js';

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
  return { userId: (res.json() as { user: { id: string } }).user.id, cookie };
}

const FEED_XML = `<?xml version="1.0"?>
<rss version="2.0"><channel><title>The Diff</title>
<item><title>Capital intensity is back</title><link>https://thediff.co/p/1</link>
<guid>https://thediff.co/p/1</guid><pubDate>Wed, 10 Jun 2026 10:00:00 GMT</pubDate>
<description>A readable essay.</description></item>
</channel></rss>`;

/** Serves a feed for `has-feed` domains and 404s everything else. */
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

const publicDns = async () => [{ address: '93.184.216.34', family: 4 }];

describe('source subscribe / provisioning', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({
      prisma,
      signer: createFakeSigner(),
      seedFetch: feedFetch,
      seedDnsLookup: publicDns,
    });
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  beforeEach(async () => {
    await prisma.userIssueEvent.deleteMany();
    await prisma.newsletterIssue.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.newsletterSource.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.user.deleteMany();
  });

  async function seedSource(overrides: Record<string, unknown> = {}) {
    return upsertSource(
      { prisma },
      { domain: 'has-feed.example.com', name: 'The Diff', ...overrides },
    );
  }

  it('goes ACTIVE and seeds editions when the feed parses', async () => {
    const { cookie } = await registerAndLogin(app, 'sub-active@example.com');
    const source = await seedSource();

    const res = await app.inject({
      method: 'POST',
      url: `/sources/${source.id}/subscribe`,
      cookies: { [SESSION_COOKIE]: cookie },
      payload: {},
    });

    expect(res.statusCode).toBe(201);
    const body = res.json() as { provisionState: string; issuesSeeded: number; sourceId: string };
    expect(body.provisionState).toBe('ACTIVE');
    expect(body.issuesSeeded).toBe(1);
    expect(body.sourceId).toBe(source.id);
  });

  it('persists the resolved feed URL onto the source', async () => {
    const { cookie } = await registerAndLogin(app, 'sub-feedurl@example.com');
    const source = await seedSource();

    await app.inject({
      method: 'POST',
      url: `/sources/${source.id}/subscribe`,
      cookies: { [SESSION_COOKIE]: cookie },
      payload: {},
    });

    const row = await prisma.newsletterSource.findUnique({
      where: { id: source.id },
      select: { rssUrl: true, senderId: true, status: true },
    });
    expect(row?.rssUrl).toContain('has-feed.example.com');
    expect(row?.senderId).not.toBeNull();
    expect(row?.status).toBe('ACTIVE');
  });

  it('asks for verification when there is no feed but there is a signup page', async () => {
    const { cookie } = await registerAndLogin(app, 'sub-verify@example.com');
    const source = await upsertSource(
      { prisma },
      {
        domain: 'no-feed.example.com',
        name: 'Aviation Week',
        signupUrl: 'https://no-feed.example.com/subscribe',
        platform: 'substack',
      },
    );

    const res = await app.inject({
      method: 'POST',
      url: `/sources/${source.id}/subscribe`,
      cookies: { [SESSION_COOKIE]: cookie },
      payload: {},
    });

    expect(res.statusCode).toBe(201);
    const body = res.json() as { provisionState: string; verificationUrl: string | null };
    expect(body.provisionState).toBe('VERIFICATION_REQUIRED');
    expect(body.verificationUrl).toBe('https://no-feed.example.com/subscribe');
  });

  it('FAILS honestly when there is neither a feed nor a signup page', async () => {
    const { cookie } = await registerAndLogin(app, 'sub-failed@example.com');
    const source = await upsertSource(
      { prisma },
      { domain: 'no-feed.example.com', name: 'Nowhere Weekly' },
    );

    const res = await app.inject({
      method: 'POST',
      url: `/sources/${source.id}/subscribe`,
      cookies: { [SESSION_COOKIE]: cookie },
      payload: {},
    });

    const body = res.json() as { provisionState: string; verificationUrl: string | null };
    expect(body.provisionState).toBe('FAILED');
    expect(body.verificationUrl).toBeNull();
  });

  it('is idempotent — re-subscribing never demotes an active subscription', async () => {
    const { cookie } = await registerAndLogin(app, 'sub-idempotent@example.com');
    const source = await seedSource();

    const first = await app.inject({
      method: 'POST',
      url: `/sources/${source.id}/subscribe`,
      cookies: { [SESSION_COOKIE]: cookie },
      payload: {},
    });
    expect((first.json() as { provisionState: string }).provisionState).toBe('ACTIVE');

    // Second time round every edition dedupes on content hash, so seeding
    // reports 0 — which must not be read as "this stopped working".
    const second = await app.inject({
      method: 'POST',
      url: `/sources/${source.id}/subscribe`,
      cookies: { [SESSION_COOKIE]: cookie },
      payload: {},
    });
    expect(second.statusCode).toBe(201);
    expect((second.json() as { provisionState: string }).provisionState).toBe('ACTIVE');
    expect(await prisma.subscription.count()).toBe(1);
  });

  it('mints exactly one ingest alias and keeps it stable across re-subscribes', async () => {
    const { cookie } = await registerAndLogin(app, 'sub-alias@example.com');
    const source = await seedSource();

    await app.inject({
      method: 'POST',
      url: `/sources/${source.id}/subscribe`,
      cookies: { [SESSION_COOKIE]: cookie },
      payload: {},
    });
    const after1 = await prisma.subscription.findFirstOrThrow({
      select: { ingestAddress: true },
    });
    // The tag drops only the final TLD, so `has-feed.example.com` keeps the
    // meaningful subdomain: `hasfeedexample`.
    expect(after1.ingestAddress).toMatch(/^u-[^@+]+\+hasfeedexample@in\.nevarroapp\.com$/);

    await app.inject({
      method: 'POST',
      url: `/sources/${source.id}/subscribe`,
      cookies: { [SESSION_COOKIE]: cookie },
      payload: {},
    });
    const after2 = await prisma.subscription.findFirstOrThrow({
      select: { ingestAddress: true },
    });
    // The address is already out there with the publisher — never rotate it.
    expect(after2.ingestAddress).toBe(after1.ingestAddress);
  });

  it('unsubscribing cancels both status machines and releases the alias', async () => {
    const { cookie } = await registerAndLogin(app, 'sub-unsub@example.com');
    const source = await seedSource();

    await app.inject({
      method: 'POST',
      url: `/sources/${source.id}/subscribe`,
      cookies: { [SESSION_COOKIE]: cookie },
      payload: {},
    });

    const res = await app.inject({
      method: 'POST',
      url: `/sources/${source.id}/unsubscribe`,
      cookies: { [SESSION_COOKIE]: cookie },
    });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { provisionState: string }).provisionState).toBe('CANCELLED');

    const row = await prisma.subscription.findFirstOrThrow({
      select: { status: true, provisionState: true, ingestAddress: true },
    });
    expect(row.status).toBe('UNSUBSCRIBED');
    expect(row.provisionState).toBe('CANCELLED');
    // Released so alias routing stops and the unique index is free again.
    expect(row.ingestAddress).toBeNull();
  });

  it('verification-ack records the handoff but does NOT claim the subscription works', async () => {
    const { cookie } = await registerAndLogin(app, 'sub-ack@example.com');
    const source = await upsertSource(
      { prisma },
      {
        domain: 'no-feed.example.com',
        name: 'Aviation Week',
        signupUrl: 'https://no-feed.example.com/subscribe',
      },
    );
    await app.inject({
      method: 'POST',
      url: `/sources/${source.id}/subscribe`,
      cookies: { [SESSION_COOKIE]: cookie },
      payload: {},
    });

    const res = await app.inject({
      method: 'POST',
      url: `/sources/${source.id}/verification-ack`,
      cookies: { [SESSION_COOKIE]: cookie },
      payload: { acknowledged: true },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json() as { provisionState: string; detail: string };
    // Clicking Continue is not evidence that signup succeeded.
    expect(body.provisionState).toBe('VERIFICATION_REQUIRED');
    expect(body.detail).toContain('first edition arrives');
  });

  it('rejects a verification-ack that does not explicitly acknowledge', async () => {
    const { cookie } = await registerAndLogin(app, 'sub-ack-empty@example.com');
    const source = await seedSource();
    const res = await app.inject({
      method: 'POST',
      url: `/sources/${source.id}/verification-ack`,
      cookies: { [SESSION_COOKIE]: cookie },
      payload: {},
    });
    expect(res.statusCode).toBe(400);
  });

  it('404s another user’s subscription rather than 403ing it', async () => {
    const owner = await registerAndLogin(app, 'sub-owner@example.com');
    const stranger = await registerAndLogin(app, 'sub-stranger@example.com');
    const source = await seedSource();

    await app.inject({
      method: 'POST',
      url: `/sources/${source.id}/subscribe`,
      cookies: { [SESSION_COOKIE]: owner.cookie },
      payload: {},
    });

    for (const url of [`/sources/${source.id}/subscription`, `/sources/${source.id}/unsubscribe`]) {
      const res = await app.inject({
        method: url.endsWith('subscription') ? 'GET' : 'POST',
        url,
        cookies: { [SESSION_COOKIE]: stranger.cookie },
      });
      expect(res.statusCode).toBe(404);
    }
  });

  it('requires a session on every write route', async () => {
    const source = await seedSource();
    for (const [method, url] of [
      ['POST', `/sources/${source.id}/subscribe`],
      ['POST', `/sources/${source.id}/unsubscribe`],
      ['GET', `/sources/${source.id}/subscription`],
      ['POST', `/sources/${source.id}/verification-ack`],
    ] as const) {
      const res = await app.inject({ method, url, payload: {} });
      expect(res.statusCode).toBe(401);
    }
  });
});

describe('handing the publisher an address', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;
  let signupBodies: Record<string, unknown>[];

  beforeAll(async () => {
    prisma = await setupTestDb();
    signupBodies = [];
    const signupFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      signupBodies.push(JSON.parse(String(init?.body ?? '{}')));
      return new Response(JSON.stringify({ signupStatus: 'subscribed' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    app = await createTestServer({
      prisma,
      signer: createFakeSigner(),
      seedFetch: feedFetch,
      seedDnsLookup: publicDns,
      signupFetch,
      config: { SEARCH_SERVICE_URL: 'http://search.test' },
    });
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  // The alias used to be minted *after* the signup attempt, so the publisher
  // only ever learned the bare account address and the alias — minted, indexed,
  // unique-constrained — was never used by anything. This is the assertion that
  // the handoff actually happens.
  it('signs up with the per-subscription alias, not the bare address', async () => {
    const { cookie } = await registerAndLogin(app, 'handoff@example.com');
    // No `has-feed` in the domain, so nothing seeds and the provider is tried.
    const source = await upsertSource(
      { prisma },
      { domain: 'no-feed.example.com', name: 'Feedless Weekly' },
    );

    const res = await app.inject({
      method: 'POST',
      url: `/sources/${source.id}/subscribe`,
      cookies: { [SESSION_COOKIE]: cookie },
      payload: {},
    });
    expect(res.statusCode).toBe(201);

    const stored = await prisma.subscription.findFirstOrThrow({
      select: { ingestAddress: true },
    });
    expect(stored.ingestAddress).toMatch(/^u-[^@+]+\+nofeedexample@in\.nevarroapp\.com$/);

    expect(signupBodies).toHaveLength(1);
    expect(signupBodies[0]?.subscribe_email).toBe(stored.ingestAddress);
  });
});

describe('subscribe rate limiting', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({
      prisma,
      signer: createFakeSigner(),
      seedFetch: feedFetch,
      seedDnsLookup: publicDns,
      // A low ceiling keeps this about the control rather than about inserting
      // a hundred rows.
      config: { SUBSCRIBE_DAILY_LIMIT: 2 },
    });
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  it('enforces the durable daily subscribe ceiling', async () => {
    const { userId, cookie } = await registerAndLogin(app, 'sub-daily@example.com');
    const source = await upsertSource(
      { prisma },
      { domain: 'has-feed.example.com', name: 'The Diff' },
    );

    // Fill the day's quota with rows created directly, so the in-process burst
    // window (a separate control) isn't what's being measured here.
    for (let i = 0; i < 2; i++) {
      const sender = await prisma.newsletterSender.create({
        data: { fromEmail: `filler-${i}@example.com`, fromName: 'Filler', domain: 'example.com' },
      });
      await prisma.subscription.create({ data: { userId, senderId: sender.id } });
    }

    const res = await app.inject({
      method: 'POST',
      url: `/sources/${source.id}/subscribe`,
      cookies: { [SESSION_COOKIE]: cookie },
      payload: {},
    });
    expect(res.statusCode).toBe(429);
    expect((res.json() as { error: string }).error).toBe('RateLimited');
  });
});
