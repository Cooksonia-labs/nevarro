import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createFakeSigner, createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { upsertSource } from '../src/services/sources/source-service.js';

/**
 * A feed item with no body is not an edition, and must not be seeded as one.
 *
 * `persistSeedIssue` used to substitute `<p>{title}</p>` for a zero-byte item
 * body. That is worse than skipping, and invisible from every direction: the
 * stub row counts toward `deliverableIssues`, so rule 1 of `decideProvisioning`
 * reports the subscription ACTIVE, while every edition the reader opens is its
 * own headline and nothing else. The subscription looks healthy precisely
 * because it delivered something unreadable.
 *
 * TLDR is the worked example — its feed carries systematically zero-byte item
 * bodies, and it is one of three cards a new account sees on first run.
 *
 * The two halves are tested separately on purpose. Counting seeded rows proves
 * the skip; reading `provisionState` back proves the skip is what makes the
 * honest state reachable. A change that skipped the row but still reported
 * ACTIVE would pass the first and fail the second.
 */

const SESSION_COOKIE = 'flimsi_session';

/** Every item carries a title and no body tag at all — the TLDR shape. */
const BODYLESS_FEED = `<?xml version="1.0"?>
<rss version="2.0"><channel><title>Headlines Only</title>
<item><title>Big thing happened</title><link>https://bodyless.example.com/p/1</link>
<guid>https://bodyless.example.com/p/1</guid>
<pubDate>Wed, 10 Jun 2026 10:00:00 GMT</pubDate></item>
<item><title>Another big thing</title><link>https://bodyless.example.com/p/2</link>
<guid>https://bodyless.example.com/p/2</guid>
<pubDate>Tue, 09 Jun 2026 10:00:00 GMT</pubDate></item>
</channel></rss>`;

/** One real body, one empty element, one absent — all three shapes in one feed. */
const MIXED_FEED = `<?xml version="1.0"?>
<rss version="2.0"><channel><title>Mixed</title>
<item><title>Has a body</title><link>https://mixed.example.com/p/1</link>
<guid>https://mixed.example.com/p/1</guid>
<pubDate>Wed, 10 Jun 2026 10:00:00 GMT</pubDate>
<description>A genuinely readable paragraph of newsletter.</description></item>
<item><title>Empty description element</title><link>https://mixed.example.com/p/2</link>
<guid>https://mixed.example.com/p/2</guid>
<pubDate>Tue, 09 Jun 2026 10:00:00 GMT</pubDate>
<description></description></item>
<item><title>No description element</title><link>https://mixed.example.com/p/3</link>
<guid>https://mixed.example.com/p/3</guid>
<pubDate>Mon, 08 Jun 2026 10:00:00 GMT</pubDate></item>
</channel></rss>`;

const feedFetch = vi.fn(async (input: RequestInfo | URL) => {
  const url = typeof input === 'string' ? input : input.toString();
  const xml = url.includes('bodyless') ? BODYLESS_FEED : url.includes('mixed') ? MIXED_FEED : null;
  if (!xml) return new Response('', { status: 404 });
  return new Response(xml, { status: 200, headers: { 'content-type': 'application/rss+xml' } });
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

describe('seeding skips feed items with no body', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;
  let signer: ReturnType<typeof createFakeSigner>;

  beforeAll(async () => {
    prisma = await setupTestDb();
    signer = createFakeSigner();
    app = await createTestServer({
      prisma,
      signer,
      seedFetch: feedFetch,
      seedDnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
    });
  });

  afterAll(async () => {
    await app?.close();
    await teardownTestDb();
  });

  /**
   * Each case gets its own publication domain. `contentHash` is
   * `sha256(senderId + ':' + guid)` — global, not per-user — so a shared domain
   * would hand every case after the first a zero-seed subscription for the wrong
   * reason and test nothing it claims to.
   */
  async function subscribeAs(
    email: string,
    domain: string,
  ): Promise<{ userId: string; cookie: string }> {
    const who = await registerAndLogin(app, email);
    const source = await upsertSource({ prisma }, { domain, name: domain, category: 'tech' });
    const res = await app.inject({
      method: 'POST',
      url: `/sources/${source.id}/subscribe`,
      cookies: { [SESSION_COOKIE]: who.cookie },
      payload: {},
    });
    expect(res.statusCode).toBe(201);
    return who;
  }

  it('seeds nothing from a feed whose every item is a bare headline', async () => {
    const { userId } = await subscribeAs('tldr-shape@example.com', 'bodyless.example.com');

    const sub = await prisma.subscription.findFirstOrThrow({ where: { userId } });
    const issues = await prisma.newsletterIssue.count({ where: { senderId: sub.senderId } });

    // The feed parsed and returned two items. Both were skipped, so nothing was
    // stored and nothing was uploaded — not one stub row, not one R2 object.
    expect(issues).toBe(0);
    expect(signer.calls.some((c) => c.key.includes('bodyless'))).toBe(false);
  });

  it('does not report ACTIVE off a feed that delivered no readable edition', async () => {
    // This is the half that matters to a user. Seeding a stub satisfied
    // `deliverableIssues > 0`, which is the first and strongest rule in
    // `decideProvisioning`, so the subscription claimed to be working.
    const { userId } = await subscribeAs('tldr-state@example.com', 'bodyless-state.example.com');

    const sub = await prisma.subscription.findFirstOrThrow({
      where: { userId },
      select: { provisionState: true, deliverySource: true },
    });

    expect(sub.provisionState).not.toBe('ACTIVE');
    // Nothing is being delivered, so there is no source to record.
    expect(sub.deliverySource).toBe('UNKNOWN');
  });

  it('seeds only the items that carry a body, and still reports ACTIVE', async () => {
    // The skip must not be a blunt "any empty item poisons the feed" rule: a
    // publisher with one thin item and two real ones is a working subscription.
    const { userId } = await subscribeAs('mixed-feed@example.com', 'mixed.example.com');

    const sub = await prisma.subscription.findFirstOrThrow({
      where: { userId },
      select: { senderId: true, provisionState: true, deliverySource: true },
    });
    const subjects = (
      await prisma.newsletterIssue.findMany({
        where: { senderId: sub.senderId },
        select: { subject: true },
      })
    ).map((i) => i.subject);

    expect(subjects).toEqual(['Has a body']);
    expect(subjects).not.toContain('Empty description element');
    expect(subjects).not.toContain('No description element');

    // One readable edition is still a delivering subscription.
    expect(sub.provisionState).toBe('ACTIVE');
    expect(sub.deliverySource).toBe('RSS');
  });
});
