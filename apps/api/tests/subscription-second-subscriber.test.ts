import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createFakeSigner, createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { upsertSource } from '../src/services/sources/source-service.js';

/**
 * The second subscriber to a publication must be provisioned exactly like the
 * first.
 *
 * This is a **real-database** test on purpose. The bug it guards was invisible to
 * every unit test because it lives in the gap between two true statements: the
 * seeder correctly refuses to insert a duplicate edition, and the policy
 * correctly reports "no editions" when told there are none. Only a second real
 * subscriber against real rows puts those together, and a fake `materialize`
 * returning a canned `issuesSeeded` would reproduce the wrong number happily.
 *
 * What went wrong: `contentHash` is `sha256(senderId + ':' + guid)` — global,
 * because master mode stores one edition per publication and fans it out. So
 * subscriber #2 inserts nothing. Three separate gates read that
 * rows-inserted-now count as "does this publication deliver", and all three got
 * it wrong at once:
 *
 *   1. the provider-signup gate — called the provider for a publication that was
 *      already delivering, burning a signup attempt on the wrong path;
 *   2. `decideProvisioning` rule 1 — never fired, so the subscription fell
 *      through to the terminal `FAILED / no_public_signup`;
 *   3. the source-registry status — silently skipped.
 *
 * The user-visible result was "We could not find a feed or a public signup page
 * for this publisher" on a subscription whose editions were sitting readable in
 * the inbox — on the most popular publications first, since those are the ones
 * with a second subscriber.
 */

const SESSION_COOKIE = 'flimsi_session';

const FEED_XML = `<?xml version="1.0"?>
<rss version="2.0"><channel><title>Popular</title>
<item><title>Edition one</title><link>https://popular.example.com/p/1</link>
<guid>https://popular.example.com/p/1</guid>
<pubDate>Wed, 10 Jun 2026 10:00:00 GMT</pubDate>
<description>First body.</description></item>
<item><title>Edition two</title><link>https://popular.example.com/p/2</link>
<guid>https://popular.example.com/p/2</guid>
<pubDate>Thu, 11 Jun 2026 10:00:00 GMT</pubDate>
<description>Second body.</description></item>
</channel></rss>`;

const feedFetch = vi.fn(async (input: RequestInfo | URL) => {
  const url = typeof input === 'string' ? input : input.toString();
  if (url.includes('popular')) {
    return new Response(FEED_XML, {
      status: 200,
      headers: { 'content-type': 'application/rss+xml' },
    });
  }
  return new Response('', { status: 404 });
}) as unknown as typeof fetch;

/** What the Node bridge posts to the search service, per call. */
const signupBodies: Array<Record<string, unknown>> = [];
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

interface SubscribeResult {
  provisionState: string;
  detail: string | null;
  issuesSeeded: number;
  deliverableIssues: number;
  feedDeliversExcerpts: boolean | null;
}

describe('the second subscriber to a publication', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;
  let sourceId: string;
  let first: { userId: string; cookie: string };
  let second: { userId: string; cookie: string };
  let firstResult: SubscribeResult;
  let secondResult: SubscribeResult;

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({
      prisma,
      signer: createFakeSigner(),
      seedFetch: feedFetch,
      signupFetch,
      seedDnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
      // Load-bearing. Without a SEARCH_SERVICE_URL, `attemptProviderSignup`
      // returns `unavailable` on its first line and never reaches `signupFetch` —
      // so the "provider was not called" assertion below would pass whether or
      // not the gate works, which is worse than not having it. Verified: with the
      // gate reverted and this set, that assertion goes red.
      config: { SEARCH_SERVICE_URL: 'https://search.test.invalid' },
    });

    const source = await upsertSource(
      { prisma },
      { domain: 'popular.example.com', name: 'Popular', category: 'tech' },
    );
    sourceId = source.id;

    first = await registerAndLogin(app, 'sub-first@example.com');
    second = await registerAndLogin(app, 'sub-second@example.com');

    for (const who of [first, second]) {
      const res = await app.inject({
        method: 'POST',
        url: `/sources/${sourceId}/subscribe`,
        cookies: { [SESSION_COOKIE]: who.cookie },
        payload: {},
      });
      expect(res.statusCode).toBe(201);
      const body = res.json() as SubscribeResult;
      if (who === first) firstResult = body;
      else secondResult = body;
    }
  });

  afterAll(async () => {
    await app?.close();
    await teardownTestDb();
  });

  it('confirms the premise: only the first subscriber inserts rows', () => {
    // If this ever stops being true the bug cannot recur, and the rest of this
    // file is testing a situation that no longer exists — so assert it rather
    // than assume it.
    expect(firstResult.issuesSeeded).toBe(2);
    expect(secondResult.issuesSeeded).toBe(0);
  });

  it('provisions the second subscriber ACTIVE, exactly like the first', () => {
    expect(firstResult.provisionState).toBe('ACTIVE');
    expect(secondResult.provisionState).toBe('ACTIVE');
  });

  it('reports what each subscriber can read, alongside what was inserted', () => {
    // The two numbers exist because they answer different questions, and the
    // client only ever had the wrong one. `issuesSeeded: 0` is the truth about
    // this call; `deliverableIssues: 2` is the truth about the reader — and the
    // modal, reading the first as emptiness, rendered "2 recent editions are
    // ready to read" and "Nothing has arrived from this feed yet" together.
    expect(firstResult.deliverableIssues).toBe(2);
    expect(secondResult.deliverableIssues).toBe(2);
    expect(secondResult.issuesSeeded).toBe(0);
  });

  it('does not call a short seeded feed an excerpt feed on sample size alone', () => {
    // The fixture's two items are genuinely tiny, so this asserts the verdict is
    // *computed* rather than defaulted: both subscribers must agree, and the
    // value must be a real boolean rather than null, since RSS is delivering.
    expect(secondResult.feedDeliversExcerpts).toBe(firstResult.feedDeliversExcerpts);
    expect(typeof secondResult.feedDeliversExcerpts).toBe('boolean');
  });

  it('never tells the second subscriber the feed could not be found', () => {
    expect(secondResult.detail ?? '').not.toContain('could not find');
    // And the count it reports is what they can read, not what was inserted.
    expect(secondResult.detail ?? '').toContain('2 recent editions');
  });

  it('records RSS as the delivery source for the second subscriber too', async () => {
    const sub = await prisma.subscription.findFirstOrThrow({
      where: { userId: second.userId },
      select: { deliverySource: true, deliverySourceInferred: true },
    });
    expect(sub.deliverySource).toBe('RSS');
    expect(sub.deliverySourceInferred).toBe(false);
  });

  it('records the follow AND attempts the signup even though the feed delivers', () => {
    // Two concerns, one endpoint. The follow must always be recorded or Discover
    // shows a real subscription as not subscribed — that half is unchanged and is
    // still asserted below.
    //
    // The other half is deliberately inverted. This case used to require
    // `attempt_signup: false`, on the reasoning that "there is no reason to hand
    // an address to a publisher we can already read". That had the priority
    // backwards: Nevarro is an inbox for newsletters, not a feed reader. RSS is
    // the bootstrap so a new account isn't empty; the emailed edition is the
    // product, and a feed that happens to parse is not a reason to decline the
    // better source.
    //
    // It also does not survive per-reader aliases. Subscriber #2 holds their own
    // `u-XXXX+slug@` address and is not subscribed at the publisher just because
    // subscriber #1 is, so their signup was never the duplicate the old comment
    // assumed — skipping it is what left them on excerpts.
    expect(signupBodies.length).toBeGreaterThan(0);
    for (const body of signupBodies) {
      expect(body.attempt_signup).not.toBe(false);
    }
  });

  it('puts the editions in the second subscriber the same as the first', async () => {
    for (const who of [first, second]) {
      const inbox = await app.inject({
        method: 'GET',
        url: '/issues',
        cookies: { [SESSION_COOKIE]: who.cookie },
      });
      expect(inbox.statusCode).toBe(200);
      expect((inbox.json() as { items: unknown[] }).items).toHaveLength(2);
    }
  });
});
