import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createFakeSigner, createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { upsertSource } from '../src/services/sources/source-service.js';
import { containsInboundAddress } from '../src/services/accounts/inbound-address.js';

/**
 * One reader's delivery identity must never reach another reader — and no
 * delivery address may appear on a surface that was not built to carry one.
 *
 * **The rule changed once, narrowly.** It used to be "never leaves the server,
 * not even to its owner". The two owner-scoped subscription-status routes now
 * return the caller's *own* `ingestAddress`, because the product invariant is
 * that every reader has their own address and a reader cannot sign up at a
 * publisher with an address they were never handed — the honest
 * VERIFICATION_REQUIRED handoff was sending people to a signup form with
 * nothing to type. `bearsAlias` below is the entire allowlist.
 *
 * Everything that made this file worth having is unchanged and is asserted
 * harder, not softer:
 *   - no route, allowlisted or not, may carry *another* user's address;
 *   - no route outside the allowlist may carry the caller's own;
 *   - the bare account address (`u-XXXXXXXX@…`, no `+tag`) still appears
 *     nowhere at all — the alias is offered, the account identity is not;
 *   - and an allowlisted route must actually return the alias, so the
 *     allowlist cannot quietly become a hole nothing fills.
 *
 * This is a **string check across a route matrix** rather than a per-field
 * review, deliberately: the failure mode it guards against is someone adding a
 * bare `findMany` on `subscription` (which returns every scalar) and shipping
 * the alias by accident. A per-field review passes the day it's written and
 * rots; this keeps working as routes are added, and the cost of one more entry
 * in the matrix is a single line.
 */
const SESSION_COOKIE = 'flimsi_session';

/*
 * Every assertion below scans `containsInboundAddress`, which covers every
 * domain we have ever minted on — not just the current one.
 *
 * This file used to compare against the single literal `'@in.nevarroapp.com'`.
 * Two domains are live: accounts predating the Nevarro rename still hold
 * `@in.flimsi.app`. A leak of one of those would have sailed straight past the
 * route-matrix scan, and worse, the setup guards would have *failed* rather
 * than scanned had a legacy account ever been the fixture.
 */

const FEED_XML = `<?xml version="1.0"?>
<rss version="2.0"><channel><title>The Diff</title>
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
  if (res.statusCode !== 201) {
    throw new Error(`register failed: ${res.statusCode} ${res.body}`);
  }
  const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE)?.value;
  if (!cookie) throw new Error('no session cookie');
  return { userId: (res.json() as { user: { id: string } }).user.id, cookie };
}

describe('the hidden delivery address never leaves the server', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;
  let alice: { userId: string; cookie: string };
  let bob: { userId: string; cookie: string };
  let sourceId: string;
  let issueId: string;
  let aliceAlias: string;
  let bobAlias: string;

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({
      prisma,
      signer: createFakeSigner(),
      seedFetch: feedFetch,
      seedDnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
    });

    alice = await registerAndLogin(app, 'privacy-alice@example.com');
    bob = await registerAndLogin(app, 'privacy-bob@example.com');

    const source = await upsertSource(
      { prisma },
      { domain: 'has-feed.example.com', name: 'The Diff', category: 'finance' },
    );
    sourceId = source.id;

    // Both users subscribe, so every listing has an alias in reach.
    for (const who of [alice, bob]) {
      const res = await app.inject({
        method: 'POST',
        url: `/sources/${sourceId}/subscribe`,
        cookies: { [SESSION_COOKIE]: who.cookie },
        payload: {},
      });
      expect(res.statusCode).toBe(201);
    }

    const aliases = await prisma.subscription.findMany({
      select: { userId: true, ingestAddress: true },
    });
    aliceAlias = aliases.find((a) => a.userId === alice.userId)?.ingestAddress ?? '';
    bobAlias = aliases.find((a) => a.userId === bob.userId)?.ingestAddress ?? '';

    // Guard the guard: if aliases stopped being minted this test would pass
    // vacuously and quietly stop protecting anything.
    expect(containsInboundAddress(aliceAlias)).toBe(true);
    expect(containsInboundAddress(bobAlias)).toBe(true);
    expect(aliceAlias).not.toBe(bobAlias);

    const issue = await prisma.newsletterIssue.findFirstOrThrow({ select: { id: true } });
    issueId = issue.id;
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  /** Every authenticated surface that touches a subscription, issue, or source. */
  const routes: { method: 'GET' | 'POST'; url: () => string; payload?: Record<string, unknown> }[] =
    [
      { method: 'GET', url: () => '/auth/me' },
      { method: 'GET', url: () => '/sources' },
      { method: 'GET', url: () => `/sources/${sourceId}` },
      { method: 'GET', url: () => `/sources/${sourceId}/subscription` },
      { method: 'GET', url: () => '/subscriptions' },
      { method: 'GET', url: () => '/subscriptions/summary' },
      { method: 'GET', url: () => '/subscriptions/cancel-candidates' },
      { method: 'GET', url: () => '/subscriptions/savings' },
      { method: 'GET', url: () => '/issues' },
      { method: 'GET', url: () => '/issues/counts' },
      { method: 'GET', url: () => `/issues/${issueId}` },
      { method: 'GET', url: () => '/inbox/top-pick' },
      { method: 'GET', url: () => '/inbox/suggestions' },
      { method: 'GET', url: () => '/recommendations' },
      { method: 'GET', url: () => '/stats' },
      { method: 'GET', url: () => '/settings/digest' },
      { method: 'GET', url: () => '/digest/preview' },
      { method: 'GET', url: () => '/notifications/latest' },
      { method: 'GET', url: () => '/stacks' },
    ];

  /**
   * The only surfaces allowed to return the caller's own alias. Both are
   * owner-scoped: their Prisma queries filter on `userId`, so a row they return
   * is always the caller's.
   */
  // A predicate, not a precomputed Set: `sourceId` is assigned in `beforeAll`,
  // so anything evaluated in the describe body would capture `undefined`, match
  // nothing, and turn the exclusions below into no-ops.
  const bearsAlias = (url: string) => url === `/sources/${sourceId}/subscription`;

  it('never returns a per-source ingest alias outside the two owner-scoped routes', async () => {
    for (const route of routes) {
      if (bearsAlias(route.url())) continue;
      const res = await app.inject({
        method: route.method,
        url: route.url(),
        cookies: { [SESSION_COOKIE]: alice.cookie },
        ...(route.payload !== undefined ? { payload: route.payload } : {}),
      });
      // A 404/503 is fine — the point is only that a *body* never carries one.
      expect(
        res.body.includes(aliceAlias),
        `${route.method} ${route.url()} leaked an ingest alias: ${res.body.slice(0, 400)}`,
      ).toBe(false);
    }
  });

  it('does return the caller their own alias, on the routes built to', async () => {
    // Guards the allowlist against becoming a hole nothing fills: if the field
    // stopped being returned, the exclusions above would pass vacuously and this
    // file would go back to proving the old rule while claiming the new one.
    const res = await app.inject({
      method: 'GET',
      url: `/sources/${sourceId}/subscription`,
      cookies: { [SESSION_COOKIE]: alice.cookie },
    });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { ingestAddress: string | null }).ingestAddress).toBe(aliceAlias);
  });

  it('gives the owner the alias but never the bare account address', async () => {
    // The alias is `u-XXXXXXXX+slug@`; the account address is `u-XXXXXXXX@`.
    // Handing over the alias necessarily reveals the token — that is inherent
    // and accepted — but no surface hands over the account identity itself,
    // which is what `flimsiAddress` was dropped from `/auth/me` to stop.
    const account = await prisma.accountAddress.findFirstOrThrow({
      where: { isPrimary: true, account: { userId: alice.userId } },
      select: { address: true },
    });
    for (const route of routes) {
      const res = await app.inject({
        method: route.method,
        url: route.url(),
        cookies: { [SESSION_COOKIE]: alice.cookie },
        ...(route.payload !== undefined ? { payload: route.payload } : {}),
      });
      expect(
        res.body.includes(account.address),
        `${route.method} ${route.url()} leaked the bare account address`,
      ).toBe(false);
    }
  });

  /**
   * No delivery address of any kind reaches a client — not the per-source
   * alias, and not the bare `flimsiAddress` either.
   *
   * `GET /auth/me` used to return the caller's own `flimsiAddress` (and mobile
   * Settings rendered it), which contradicted CLAUDE.md's "never shown in the
   * UI". It was the owner seeing their own address rather than a cross-user
   * leak, but the address is functionally a shared secret, so it was dropped
   * from the payload entirely. This assertion is what keeps it out.
   */
  it('never returns a delivery address of any kind, outside those routes', async () => {
    for (const route of routes) {
      if (bearsAlias(route.url())) continue;
      const res = await app.inject({
        method: route.method,
        url: route.url(),
        cookies: { [SESSION_COOKIE]: alice.cookie },
        ...(route.payload !== undefined ? { payload: route.payload } : {}),
      });
      expect(
        containsInboundAddress(res.body),
        `${route.method} ${route.url()} leaked a delivery address: ${res.body.slice(0, 400)}`,
      ).toBe(false);
    }
  });

  it('never leaks one user’s addresses to the other, in either direction', async () => {
    const others = await prisma.accountAddress.findMany({
      where: { isPrimary: true },
      select: { address: true, account: { select: { userId: true } } },
    });
    const addressOf = (userId: string) =>
      others.find((a) => a.account?.userId === userId)?.address ?? '';

    for (const [who, other, otherAlias] of [
      [alice, bob, bobAlias],
      [bob, alice, aliceAlias],
    ] as const) {
      const otherAddress = addressOf(other.userId);
      expect(containsInboundAddress(otherAddress)).toBe(true);

      for (const route of routes) {
        const res = await app.inject({
          method: route.method,
          url: route.url(),
          cookies: { [SESSION_COOKIE]: who.cookie },
          ...(route.payload !== undefined ? { payload: route.payload } : {}),
        });
        for (const secret of [otherAlias, otherAddress]) {
          expect(
            res.body.includes(secret),
            `${route.method} ${route.url()} leaked another user's address`,
          ).toBe(false);
        }
      }
    }
  });

  it('hands the subscriber their own alias on subscribe, and takes it back on unsubscribe', async () => {
    // Subscribe is the other owner-scoped status route, and the first moment a
    // reader could act on the address.
    const status = await app.inject({
      method: 'POST',
      url: `/sources/${sourceId}/subscribe`,
      cookies: { [SESSION_COOKIE]: alice.cookie },
      payload: {},
    });
    expect(status.statusCode).toBe(201);
    expect((status.json() as { ingestAddress: string | null }).ingestAddress).toBe(aliceAlias);
    // Still only ever their own.
    expect(status.body.includes(bobAlias)).toBe(false);

    // Unsubscribing releases the alias, and the response must not hand back an
    // address to sign up with — the reader just said stop.
    const unsub = await app.inject({
      method: 'POST',
      url: `/sources/${sourceId}/unsubscribe`,
      cookies: { [SESSION_COOKIE]: alice.cookie },
    });
    expect(unsub.statusCode).toBe(200);
    expect((unsub.json() as { ingestAddress: string | null }).ingestAddress).toBeNull();
    expect(containsInboundAddress(unsub.body)).toBe(false);
  });

  it('keeps it out of public share payloads', async () => {
    const share = await app.inject({
      method: 'POST',
      url: '/shares',
      cookies: { [SESSION_COOKIE]: bob.cookie },
      payload: { issueId },
    });
    if (share.statusCode === 201) {
      const { token } = share.json() as { token: string };
      for (const url of [`/s/${token}`, `/shares/${token}/preview`]) {
        const res = await app.inject({ method: 'GET', url });
        expect(containsInboundAddress(res.body)).toBe(false);
      }
    }
  });
});
