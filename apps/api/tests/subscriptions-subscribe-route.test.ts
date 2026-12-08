import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createFakeSigner, createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { resetSubscribeBurstLimiter } from '../src/services/subscriptions/subscribe-guard.js';

/**
 * `POST /subscriptions/subscribe` — the one provisioned subscribe every client
 * surface now uses.
 *
 * Real database on purpose. What this guards is the difference between "a
 * subscription row exists" and "the subscription was provisioned", and only the
 * row can be faked. Five surfaces previously subscribed five different ways and
 * four of them recorded no `provisionState`, no `deliverySource` and no ingest
 * alias, while three never told the search service at all — every one of which
 * looked like a working subscribe from the client's side.
 */

const SESSION_COOKIE = 'flimsi_session';

const FEED_XML = `<?xml version="1.0"?>
<rss version="2.0"><channel><title>Provisioned</title>
<item><title>Edition one</title><link>https://provisioned.example.com/p/1</link>
<guid>https://provisioned.example.com/p/1</guid>
<pubDate>Wed, 10 Jun 2026 10:00:00 GMT</pubDate>
<description>Body one.</description></item>
</channel></rss>`;

const feedFetch = vi.fn(async (input: RequestInfo | URL) => {
  const url = typeof input === 'string' ? input : input.toString();
  if (url.includes('provisioned')) {
    return new Response(FEED_XML, {
      status: 200,
      headers: { 'content-type': 'application/rss+xml' },
    });
  }
  return new Response('', { status: 404 });
}) as unknown as typeof fetch;

/** Captures what the Node bridge actually posts to the search service. */
let signupBodies: Array<Record<string, unknown>> = [];
const signupFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
  signupBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
  return new Response(JSON.stringify({ signupStatus: 'signup_pending' }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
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

describe('POST /subscriptions/subscribe', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({
      prisma,
      signer: createFakeSigner(),
      seedFetch: feedFetch,
      signupFetch,
      seedDnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
      // Without a SEARCH_SERVICE_URL the bridge returns `unavailable` on its
      // first line and never reaches `signupFetch`, so every assertion about
      // what it sends would pass vacuously.
      config: { SEARCH_SERVICE_URL: 'https://search.test.invalid' },
    });
  });

  beforeEach(() => {
    signupBodies = [];
    resetSubscribeBurstLimiter();
  });

  afterAll(async () => {
    await app?.close();
    await teardownTestDb();
  });

  async function subscribe(cookie: string, payload: Record<string, unknown>) {
    return app.inject({
      method: 'POST',
      url: '/subscriptions/subscribe',
      cookies: { [SESSION_COOKIE]: cookie },
      payload,
    });
  }

  it('provisions fully from catalog metadata', async () => {
    const { userId, cookie } = await registerAndLogin(app, 'sub-route-catalog@example.com');

    const res = await subscribe(cookie, {
      newsletterId: 'provisioned.example.com',
      name: 'Provisioned',
      domain: 'provisioned.example.com',
      category: 'tech',
    });
    expect(res.statusCode).toBe(201);

    const sub = await prisma.subscription.findFirstOrThrow({
      where: { userId },
      select: {
        provisionState: true,
        provisionUpdatedAt: true,
        deliverySource: true,
        deliverySourceInferred: true,
        ingestAddress: true,
        sourceId: true,
      },
    });

    // The four things the old paths silently skipped.
    expect(sub.provisionState).toBe('ACTIVE');
    expect(sub.deliverySource).toBe('RSS');
    expect(sub.deliverySourceInferred).toBe(false);
    expect(sub.ingestAddress).toBeTruthy();
    expect(sub.sourceId).toBeTruthy();
    // `provisionUpdatedAt` is the reliable "the manager touched this" signal —
    // `provisionState` defaults to ACTIVE at the column level, so it alone proves
    // nothing.
    expect(sub.provisionUpdatedAt).not.toBeNull();
  });

  it('tells the search service, carrying the metadata that used to 404', async () => {
    const { cookie } = await registerAndLogin(app, 'sub-route-catalogrow@example.com');
    await subscribe(cookie, {
      newsletterId: 'provisioned.example.com',
      name: 'Provisioned',
      domain: 'provisioned.example.com',
    });

    // The browser used to send only an id for anything it believed was in the
    // catalog; search 404s that when `by_id` misses. name+domain+url is what
    // makes the web-result branch reachable instead.
    expect(signupBodies).toHaveLength(1);
    expect(signupBodies[0]).toMatchObject({
      newsletter_id: 'provisioned.example.com',
      name: 'Provisioned',
      domain: 'provisioned.example.com',
    });
  });

  it('forwards both halves of a paid plan to the cost tracker', async () => {
    const { cookie } = await registerAndLogin(app, 'sub-route-paid@example.com');
    await subscribe(cookie, {
      newsletterId: 'provisioned.example.com',
      name: 'Provisioned',
      domain: 'provisioned.example.com',
      costCents: 1200,
      period: 'month',
    });

    // The bridge sent neither until 2026-08-21, so routing Discover through it
    // would have silently dropped the plan the payment portal just recorded.
    expect(signupBodies[0]).toMatchObject({ price_cents: 1200, period: 'month' });
  });

  it('marks the publication paid on the very first subscribe', async () => {
    // The path that matters, and the one that was broken. `paid` was accepted by
    // the schema, documented on both union arms, and then dropped by the route —
    // so it only ever reached the database via the offline backfill script.
    //
    // A backfill can only mark rows that exist. A first-ever subscribe is what
    // *creates* the row, and with zero paid subscriptions in production every
    // paid subscribe is a first-ever one. The gate that stops us submitting a
    // paywall form reads this column, so dropping it meant the gate was never
    // armed on the only path that could arm it.
    const { cookie } = await registerAndLogin(app, 'sub-route-firstpaid@example.com');
    await subscribe(cookie, {
      newsletterId: 'charges-money.example.com',
      name: 'Charges Money',
      domain: 'charges-money.example.com',
      signupUrl: 'https://charges-money.example.com/subscribe',
      paid: true,
    });

    const source = await prisma.newsletterSource.findFirstOrThrow({
      where: { domain: 'charges-money.example.com' },
      select: { paid: true, serviceState: true },
    });
    expect(source.paid).toBe(true);
    // And the route it implies, so the reader is told about the price rather
    // than being told to tick a box.
    expect(source.serviceState).toBe('ASSISTED_PAID');
  });

  it('leaves a free publication free', async () => {
    // The gate has to be narrow: if `paid` leaked onto everything, the product
    // would hand every reader off and automate nothing.
    const { cookie } = await registerAndLogin(app, 'sub-route-firstfree@example.com');
    await subscribe(cookie, {
      newsletterId: 'free-thing.example.com',
      name: 'Free Thing',
      domain: 'free-thing.example.com',
      signupUrl: 'https://free-thing.example.com/subscribe',
    });

    const source = await prisma.newsletterSource.findFirstOrThrow({
      where: { domain: 'free-thing.example.com' },
      select: { paid: true },
    });
    expect(source.paid).toBe(false);
  });

  it('accepts a bare senderId and resolves its domain from the sender row', async () => {
    const first = await registerAndLogin(app, 'sub-route-sender-a@example.com');
    await subscribe(first.cookie, {
      newsletterId: 'provisioned.example.com',
      name: 'Provisioned',
      domain: 'provisioned.example.com',
    });
    const sender = await prisma.newsletterSender.findFirstOrThrow({
      where: { domain: 'provisioned.example.com' },
      select: { id: true },
    });

    // The recommendations grid knows only this.
    const second = await registerAndLogin(app, 'sub-route-sender-b@example.com');
    const res = await subscribe(second.cookie, { senderId: sender.id });
    expect(res.statusCode).toBe(201);

    const sub = await prisma.subscription.findFirstOrThrow({
      where: { userId: second.userId },
      select: { provisionState: true, deliverySource: true, ingestAddress: true },
    });
    // Provisioned like any other route — this path used to be a bare upsert.
    expect(sub.provisionState).toBe('ACTIVE');
    expect(sub.deliverySource).toBe('RSS');
    expect(sub.ingestAddress).toBeTruthy();
  });

  it('binds the sender it was given, not one re-derived from the domain', async () => {
    // `ensureSender` keys on `feed+<slug>@discovered.flimsi.local`, so passing
    // only a domain always lands on the synthetic discovery sender. A caller that
    // names a sender — a stack item, a recommendation — means *that* row, and
    // silently subscribing them to a different one hides every edition already
    // ingested under the real sender.
    const realSender = await prisma.newsletterSender.create({
      data: {
        fromEmail: 'letters@provisioned.example.com',
        fromName: 'Provisioned by email',
        domain: 'provisioned.example.com',
      },
      select: { id: true },
    });

    const { userId } = await registerAndLogin(app, 'sub-route-bind@example.com');
    const res = await subscribe(
      (await registerAndLogin(app, 'sub-route-bind2@example.com')).cookie,
      { senderId: realSender.id },
    );
    expect(res.statusCode).toBe(201);

    const sub = await prisma.subscription.findFirstOrThrow({
      where: { senderId: realSender.id },
      select: { senderId: true },
    });
    expect(sub.senderId).toBe(realSender.id);
    expect(userId).toBeTruthy();
  });

  it('404s an unknown senderId rather than inventing a publication', async () => {
    const { cookie } = await registerAndLogin(app, 'sub-route-nosender@example.com');
    const res = await subscribe(cookie, { senderId: 'does-not-exist' });
    expect(res.statusCode).toBe(404);
  });

  it('rejects a body that is neither shape', async () => {
    const { cookie } = await registerAndLogin(app, 'sub-route-badbody@example.com');
    const res = await subscribe(cookie, { name: 'No domain, no senderId' });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
  });

  it('requires authentication', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/subscriptions/subscribe',
      payload: { senderId: 'whatever' },
    });
    expect(res.statusCode).toBe(401);
  });
});
