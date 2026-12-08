import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { createFakeSigner, createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { upsertSource } from '../src/services/sources/source-service.js';
import { processRawInboundEmail } from '../src/workers/email-ingestion-worker.js';

/**
 * Handing a reader their own delivery address must open nothing.
 *
 * `SourceSubscriptionStatus.ingestAddress` now reaches its owner, so that a
 * reader can actually sign up at a publisher and have the edition come back
 * here. The question that change has to answer is whether possessing an address
 * — your own, or somebody else's — is ever a way into another reader's inbox.
 *
 * It is not, and the reason is structural rather than incidental: an address is
 * an *inbound routing key*, and authorization to read an edition is
 * `deliveredToUserId` plus a subscription. The two never meet. This file proves
 * that end to end rather than asserting it, including the case that actually
 * worried me — Bob knowing Alice's alias and mailing it, which routes the
 * edition to **Alice**, not to Bob.
 *
 * `sealed-box-isolation.test.js` owns the general invariant and is deliberately
 * untouched; this covers the paths that only exist now the alias is in a
 * reader's hands.
 */

const SESSION_COOKIE = 'flimsi_session';

const FEED_XML = `<?xml version="1.0"?>
<rss version="2.0"><channel><title>Platformer</title>
${[1, 2, 3]
  .map(
    (n) => `<item><title>Feed edition ${n}</title><link>https://has-feed.example.com/p/${n}</link>
<guid>https://has-feed.example.com/p/${n}</guid>
<pubDate>Wed, 0${n} Jun 2026 10:00:00 GMT</pubDate>
<description>A genuinely readable paragraph of newsletter number ${n}.</description></item>`,
  )
  .join('\n')}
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

/** The publisher's real sending identity — nothing like the discovery sender. */
const PUBLISHER_FROM = 'platformer@substack.com';

interface Who {
  userId: string;
  cookie: string;
}

describe('handing a reader their own alias', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;
  let alice: Who;
  let bob: Who;
  let sourceId: string;
  let aliceAlias: string;
  let bobAlias: string;

  const logger = { info: () => {}, warn: () => {}, error: () => {} };

  async function register(email: string): Promise<Who> {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email, password: 'strong-pw-1234' },
    });
    if (res.statusCode !== 201) throw new Error(`register failed: ${res.statusCode}`);
    return {
      userId: (res.json() as { user: { id: string } }).user.id,
      cookie: res.cookies.find((c) => c.name === SESSION_COOKIE)!.value,
    };
  }

  const get = (url: string, who: Who) =>
    app.inject({ method: 'GET', url, headers: { cookie: `${SESSION_COOKIE}=${who.cookie}` } });

  const subscribe = (who: Who) =>
    app.inject({
      method: 'POST',
      url: `/sources/${sourceId}/subscribe`,
      cookies: { [SESSION_COOKIE]: who.cookie },
      payload: {},
    });

  /** Drive one real inbound edition addressed to `to`, through the real worker. */
  async function deliverTo(to: string, subject: string) {
    const raw = await prisma.rawInboundEmail.create({
      data: {
        provider: 'postmark',
        receivedAt: new Date(),
        authVerdict: 'pass',
        deliveredTo: to,
        rawPayload: {
          From: PUBLISHER_FROM,
          FromName: 'Platformer',
          FromFull: { Email: PUBLISHER_FROM, Name: 'Platformer' },
          To: to,
          ToFull: [{ Email: to, Name: '' }],
          OriginalRecipient: to,
          Subject: subject,
          HtmlBody: `<h1>${subject}</h1><p>${'body '.repeat(80)}</p>`,
          TextBody: '',
          Date: new Date().toUTCString(),
          Headers: [
            { Name: 'List-Unsubscribe', Value: '<https://substack.com/unsub>' },
            { Name: 'List-Id', Value: '<platformer.substack.com>' },
            { Name: 'Message-ID', Value: `<${randomUUID()}@test>` },
          ],
          Attachments: [],
        } as never,
      },
      select: { id: true },
    });
    return processRawInboundEmail(
      { prisma, signer: createFakeSigner(), logger, ingestMode: 'master' },
      raw.id,
    );
  }

  const inboxSubjects = async (who: Who) =>
    ((await get('/issues', who)).json() as { items: { subject: string }[] }).items.map(
      (i) => i.subject,
    );

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({
      prisma,
      signer: createFakeSigner(),
      seedFetch: feedFetch,
      seedDnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
    });

    alice = await register(`alias-alice-${Date.now()}@example.com`);
    bob = await register(`alias-bob-${Date.now()}@example.com`);

    const source = await upsertSource(
      { prisma },
      { domain: 'has-feed.example.com', name: 'Platformer', category: 'tech' },
    );
    sourceId = source.id;

    // Both subscribe **by domain** — the path a new user actually takes, which
    // binds them to the synthetic discovery sender, not to the publisher's.
    aliceAlias = (await subscribe(alice)).json().ingestAddress;
    bobAlias = (await subscribe(bob)).json().ingestAddress;
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  it('gives each reader a different address, and only their own', async () => {
    expect(aliceAlias).toBeTruthy();
    expect(bobAlias).toBeTruthy();
    expect(aliceAlias).not.toBe(bobAlias);

    const bobsView = await get(`/sources/${sourceId}/subscription`, bob);
    expect((bobsView.json() as { ingestAddress: string }).ingestAddress).toBe(bobAlias);
    expect(bobsView.body).not.toContain(aliceAlias);
  });

  it('delivers an edition mailed to Alice’s alias to Alice, and to nobody else', async () => {
    const before = await inboxSubjects(bob);
    const result = await deliverTo(aliceAlias, 'Alice alias edition');
    expect(result.outcome).toBe('stored');

    expect(await inboxSubjects(alice)).toContain('Alice alias edition');
    // The whole point. Bob holds an ACTIVE subscription to the same publication.
    expect(await inboxSubjects(bob)).toEqual(before);
  });

  it('does not let Bob read that edition by id, even knowing it exists', async () => {
    const issue = await prisma.newsletterIssue.findFirstOrThrow({
      where: { subject: 'Alice alias edition' },
      select: { id: true, deliveredToUserId: true },
    });
    expect(issue.deliveredToUserId).toBe(alice.userId);

    // 404 not 403 — existence is never leaked by status code.
    expect((await get(`/issues/${issue.id}`, bob)).statusCode).toBe(404);
    expect((await get(`/issues/${issue.id}/body`, bob)).statusCode).toBe(404);
    expect((await get(`/issues/${issue.id}`, alice)).statusCode).toBe(200);
  });

  it('routes an edition mailed to Alice’s alias BY BOB to Alice, never to Bob', async () => {
    // The attack the address-in-hand change actually enables: Bob knows Alice's
    // alias and mails it himself. Routing is by the *recipient* address, so the
    // edition lands in Alice's box. Bob has spent effort to send Alice mail —
    // which he could already do at any email address she owns — and has gained
    // no read access whatsoever.
    const before = await inboxSubjects(bob);
    await deliverTo(aliceAlias, 'Edition Bob sent to Alice’s alias');

    expect(await inboxSubjects(alice)).toContain('Edition Bob sent to Alice’s alias');
    expect(await inboxSubjects(bob)).toEqual(before);
  });

  it('keeps the reader’s feed back catalogue when the first email arrives', async () => {
    // The regression this change had to fix first. `processAliasedDelivery` used
    // to *re-point* the aliased subscription at the publisher's real sender, and
    // the RSS editions hang off the discovery sender — so the reader traded a
    // back catalogue for one email. Measured on a real database at the time:
    // inbox 8 -> 1.
    const subjects = await inboxSubjects(alice);
    for (const n of [1, 2, 3]) expect(subjects).toContain(`Feed edition ${n}`);
    expect(subjects).toContain('Alice alias edition');

    // Two rows, one publication: the feed one still holds the alias, the new one
    // carries her on the sender the publisher mails from.
    const subs = await prisma.subscription.findMany({
      where: { userId: alice.userId },
      select: { ingestAddress: true, sourceId: true, sender: { select: { fromEmail: true } } },
    });
    expect(subs).toHaveLength(2);
    expect(subs.map((s) => s.sender.fromEmail).sort()).toEqual(
      [PUBLISHER_FROM, 'feed+has-feed-example-com@discovered.flimsi.local'].sort(),
    );
    // Both agree on the publication they belong to — that is the reconciliation
    // key, and it is per-subscription. It is never derived from the From: domain,
    // which for Substack is shared by every publication on the platform.
    expect(subs.every((s) => s.sourceId === sourceId)).toBe(true);
  });

  it('does not carry Bob on the publisher’s sender off the back of Alice’s alias', async () => {
    // Alice's alias says something about Alice's subscription and nothing about
    // Bob's. Inferring otherwise is how one reader's delivery starts steering
    // another's.
    const bobSubs = await prisma.subscription.findMany({
      where: { userId: bob.userId },
      select: { sender: { select: { fromEmail: true } } },
    });
    expect(bobSubs.map((s) => s.sender.fromEmail)).toEqual([
      'feed+has-feed-example-com@discovered.flimsi.local',
    ]);
  });
});
