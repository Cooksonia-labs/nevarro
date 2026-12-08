import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { buildDigestProps } from '../src/services/digest-service.js';
import { ROTATION_POOL } from '../src/services/digest/recommendation-rotation.js';

/**
 * The daily digest's footer recommendations, end to end against a real DB.
 *
 * **This block had no test of any kind before this file.** Nothing asserted on
 * `Recommended for you`, the `digest-recommendations` testid, or the selection
 * behind them, and it was computed by a private popularity query in
 * `digest-service.ts` that got four things wrong at once: an unordered
 * `take: limit * 4` candidate pool (so the platform's most popular newsletter
 * was usually not even a candidate), no `%.flimsi.local` filter, no DOWN-vote
 * exclusion, and no time term — the same three names every day forever.
 *
 * It now calls `buildRecommendations`, the ranker behind Discover, and deals a
 * different hand out of the ranking each local day.
 *
 * Its own file rather than another block in `digest.test.ts`, because the
 * DB-backed digest files have to be run one at a time and a 1000-line file is
 * slower to bisect when one of them goes red.
 */

/**
 * Every case here seeds a 26-deep ranked pool plus a few hundred subscription
 * rows, and the rotation cases then build eight digests over eight days. Set in
 * the file rather than behind a `--testTimeout` flag so running this one file
 * on its own behaves the same as running it in the suite.
 */
vi.setConfig({ testTimeout: 60_000 });

async function freshUser(app: FastifyInstance): Promise<{ userId: string; email: string }> {
  const email = `u-${Math.random().toString(36).slice(2)}@example.com`;
  const res = await app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: { email, password: 'strong-pw-1234' },
  });
  if (res.statusCode !== 201) throw new Error(`register failed: ${res.statusCode} ${res.body}`);
  const body = res.json() as { user: { id: string } };
  return { userId: body.user.id, email };
}

async function seedSender(
  prisma: PrismaClient,
  args: { slug: string; category?: string | null; domain?: string },
) {
  return prisma.newsletterSender.create({
    data: {
      fromEmail: `${args.slug}@${args.domain ?? `${args.slug}.example.com`}`,
      fromName: args.slug,
      domain: args.domain ?? `${args.slug}.example.com`,
      category: args.category ?? null,
      issueCount: 1,
    },
  });
}

/**
 * A reusable crowd of subscribers.
 *
 * Created straight through Prisma rather than `POST /auth/register`, and
 * created **once** for the whole pool rather than per sender. The first draft
 * registered a fresh account for every subscription — roughly 350 bcrypt
 * hashes — and every test in the file timed out at 5s. `passwordHash` is
 * nullable and nothing here authenticates as these users; they exist only to be
 * counted by `popularSenders`.
 */
async function seedCrowd(prisma: PrismaClient, size: number): Promise<string[]> {
  const emails = Array.from({ length: size }, (_, n) => `crowd-${n}@example.com`);
  await prisma.user.createMany({ data: emails.map((email) => ({ email })) });
  const rows = await prisma.user.findMany({
    where: { email: { in: emails } },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/** Subscribes the first `count` of the crowd, so popularity is strictly ranked. */
async function makePopular(prisma: PrismaClient, crowd: string[], senderId: string, count: number) {
  await prisma.subscription.createMany({
    data: crowd.slice(0, count).map((userId) => ({ userId, senderId, status: 'ACTIVE' as const })),
  });
}

describe('the daily digest footer recommendations', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({ prisma });
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  beforeEach(async () => {
    await prisma.recommendationFeedback.deleteMany();
    await prisma.userIssueEvent.deleteMany();
    await prisma.newsletterIssue.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.userDigestPreference.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.user.deleteMany();
  });

  const deps = () => ({
    prisma,
    webOrigin: 'https://nevarroapp.com',
    apiOrigin: 'https://api.nevarroapp.com',
  });

  async function recsOn(userId: string, email: string, iso: string): Promise<string[]> {
    const props = await buildDigestProps(
      { ...deps(), now: () => new Date(iso) },
      { id: userId, email, timezone: 'UTC' },
    );
    return props.recommendations.map((r) => r.senderName);
  }

  /**
   * A pool deep enough that a full set of hands exists to deal.
   *
   * The crowd is three larger than the pool is deep so a test can seed a
   * sender that is *strictly* more popular than every member of this pool —
   * which is what makes the exclusion assertions below mean something.
   */
  async function seedDeepPool(reader: { userId: string }) {
    const depth = ROTATION_POOL + 2;
    const crowd = await seedCrowd(prisma, depth + 3);
    const senders = [];
    for (let n = 0; n < depth; n++) {
      const sender = await seedSender(prisma, {
        slug: `pub-${String(n).padStart(2, '0')}`,
        category: 'news',
      });
      // Strictly descending subscriber counts, so `popularSenders`' ranking is
      // deterministic and `pub-00` is unambiguously the top of the pool.
      await makePopular(prisma, crowd, sender.id, depth - n);
      senders.push(sender);
    }
    // The reader needs an edition of their own, or there is no digest to put a
    // footer on.
    const mine = await seedSender(prisma, { slug: 'already-mine', category: 'news' });
    await prisma.subscription.create({
      data: { userId: reader.userId, senderId: mine.id, status: 'ACTIVE' },
    });
    await prisma.newsletterIssue.create({
      data: {
        senderId: mine.id,
        deliveredToUserId: reader.userId,
        subject: 'An edition to hang the digest on',
        htmlStorageKey: 'k',
        receivedAt: new Date('2026-06-14T09:00:00Z'),
      },
    });
    return { senders, mine, crowd };
  }

  /**
   * **The anti-no-op pair, against real data.**
   *
   * Drop the `rotatingHand` call and take the ranker's top three instead, and
   * the first assertion still passes while the second fails. Both matter: the
   * stability is what makes the settings preview agree with the mail that gets
   * sent (and a BullMQ retry re-send identical), and the difference is the
   * entire reason this change exists.
   */
  it('serves the same three to one reader twice on one day', async () => {
    const reader = await freshUser(app);
    await seedDeepPool(reader);

    const first = await recsOn(reader.userId, reader.email, '2026-06-15T08:00:00Z');
    const second = await recsOn(reader.userId, reader.email, '2026-06-15T20:00:00Z');

    expect(first).toHaveLength(3);
    expect(second).toEqual(first);
  });

  it('serves three different ones the next day', async () => {
    const reader = await freshUser(app);
    await seedDeepPool(reader);

    const today = await recsOn(reader.userId, reader.email, '2026-06-15T08:00:00Z');
    const tomorrow = await recsOn(reader.userId, reader.email, '2026-06-16T08:00:00Z');

    expect(today).toHaveLength(3);
    expect(tomorrow).toHaveLength(3);
    expect(today.filter((name) => tomorrow.includes(name))).toEqual([]);
  });

  /**
   * The ranking is real now. The old query's `take: limit * 4` with no
   * `orderBy` meant the most-subscribed newsletter on the platform was
   * typically never considered at all; over a full cycle of hands the deepest
   * pool member and the top-ranked one must both be reachable.
   */
  it('reaches the most popular newsletter within one cycle of hands', async () => {
    const reader = await freshUser(app);
    await seedDeepPool(reader);

    const seen = new Set<string>();
    for (let day = 0; day < 8; day++) {
      const iso = `2026-06-${String(15 + day).padStart(2, '0')}T08:00:00Z`;
      for (const name of await recsOn(reader.userId, reader.email, iso)) seen.add(name);
    }

    expect(seen.has('pub-00')).toBe(true);
    expect(seen.size).toBeGreaterThanOrEqual(ROTATION_POOL - 2);
  });

  /**
   * Three exclusions, one of which the old query got wrong in a way a reader
   * would have seen: `web-clips+<userId>@web-clips.flimsi.local` and
   * `team+<userId>@welcome.flimsi.local` are synthetic per-user senders backing
   * web clips and the welcome issue, and nothing stopped the digest
   * recommending a reader their own.
   */
  it('never recommends a synthetic sender, a subscription, or a DOWN-voted sender', async () => {
    const reader = await freshUser(app);
    const { crowd } = await seedDeepPool(reader);

    // Each of these is made strictly more popular than every member of the
    // pool, so each would rank at the very top if it were eligible. Passing can
    // therefore only be exclusion, never an accident of ranking.
    const synthetic = await seedSender(prisma, {
      slug: 'web-clips',
      domain: 'web-clips.flimsi.local',
      category: 'news',
    });
    await makePopular(prisma, crowd, synthetic.id, crowd.length);

    const refused = await seedSender(prisma, { slug: 'not-for-me', category: 'news' });
    await makePopular(prisma, crowd, refused.id, crowd.length);
    await prisma.recommendationFeedback.create({
      data: { userId: reader.userId, senderId: refused.id, signal: 'DOWN' },
    });

    // **The control that makes the three negatives non-vacuous.** Same
    // category, same top-of-the-platform popularity, but no synthetic domain,
    // no DOWN vote and not subscribed — so it *must* be recommended. Without
    // it, the assertions below would pass just as happily against a footer
    // that had stopped recommending anything at all.
    const control = await seedSender(prisma, { slug: 'perfectly-fine', category: 'news' });
    await makePopular(prisma, crowd, control.id, crowd.length);

    const seen = new Set<string>();
    for (let day = 0; day < 8; day++) {
      const iso = `2026-06-${String(15 + day).padStart(2, '0')}T08:00:00Z`;
      for (const name of await recsOn(reader.userId, reader.email, iso)) seen.add(name);
    }

    expect(seen.has('perfectly-fine')).toBe(true);
    expect(seen.has('web-clips')).toBe(false);
    expect(seen.has('not-for-me')).toBe(false);
    expect(seen.has('already-mine')).toBe(false);
  });

  /** The reader's preference still switches the whole block off. */
  it('returns nothing when the reader turned recommendations off', async () => {
    const reader = await freshUser(app);
    await seedDeepPool(reader);
    await prisma.userDigestPreference.upsert({
      where: { userId: reader.userId },
      create: { userId: reader.userId, includeRecommendations: false },
      update: { includeRecommendations: false },
    });

    expect(await recsOn(reader.userId, reader.email, '2026-06-15T08:00:00Z')).toEqual([]);
  });

  /**
   * The reason strings come from the shared score components now, mirroring
   * `DiscoverSpace.reasonFor`. The two old labels must never come back: one of
   * them (`Popular in Technology`) named a raw DB category at the reader.
   */
  it('reasons every pick without the old hand-rolled labels', async () => {
    const reader = await freshUser(app);
    await seedDeepPool(reader);

    const props = await buildDigestProps(
      { ...deps(), now: () => new Date('2026-06-15T08:00:00Z') },
      { id: reader.userId, email: reader.email, timezone: 'UTC' },
    );

    expect(props.recommendations).toHaveLength(3);
    for (const rec of props.recommendations) {
      expect(rec.reason).not.toBe('Popular on Nevarro');
      expect(rec.reason).not.toMatch(/^Popular in (?!your topics)/);
      expect(rec.reason).toMatch(
        /^(Editorial pick|Popular in your topics|Popular right now|Matches your topics|Because of what you read)$/,
      );
      // The block was inert text before — three names a reader could do
      // nothing with from inside the email.
      expect(rec.url).toBe('https://nevarroapp.com/home?space=discover');
    }
  });
});
