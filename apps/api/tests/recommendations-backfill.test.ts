import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';

const SESSION_COOKIE = 'flimsi_session';

async function freshUser(app: FastifyInstance): Promise<{ cookie: string; userId: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: {
      email: `u-${Math.random().toString(36).slice(2)}@example.com`,
      password: 'strong-pw-1234',
    },
  });
  if (res.statusCode !== 201) throw new Error(`register failed: ${res.statusCode} ${res.body}`);
  const session = res.cookies.find((c) => c.name === SESSION_COOKIE);
  if (!session) throw new Error('no session cookie');
  const body = res.json() as { user: { id: string } };
  return { cookie: session.value, userId: body.user.id };
}

function authHeaders(cookie: string) {
  return { cookie: `${SESSION_COOKIE}=${cookie}` };
}

interface RecItem {
  senderId: string;
  sender: { fromName: string; category: string | null };
  components: { cf: number; content: number; editorial: number; popularity: number };
}

async function seedSender(
  prisma: PrismaClient,
  args: { slug: string; category?: string | null; domain?: string; issueCount?: number },
) {
  return prisma.newsletterSender.create({
    data: {
      fromEmail: `${args.slug}@${args.domain ?? `${args.slug}.example.com`}`,
      fromName: args.slug,
      domain: args.domain ?? `${args.slug}.example.com`,
      category: args.category ?? null,
      issueCount: args.issueCount ?? 1,
    },
  });
}

describe('Discover recommendations — popularity backfill', () => {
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
    await prisma.newsletterSender.deleteMany();
    await prisma.user.deleteMany();
  });

  it('never returns an empty feed for a cold-start user, and labels backfill picks as popular', async () => {
    const { cookie } = await freshUser(app);

    // Two real senders made popular by *other* users' subscriptions.
    const popular = await seedSender(prisma, { slug: 'the-daily', category: 'News' });
    const alsoPopular = await seedSender(prisma, { slug: 'tech-brew', category: 'Tech' });
    for (let i = 0; i < 3; i++) {
      const other = await freshUser(app);
      await prisma.subscription.create({
        data: { userId: other.userId, senderId: popular.id, status: 'ACTIVE' },
      });
    }
    const oneFan = await freshUser(app);
    await prisma.subscription.create({
      data: { userId: oneFan.userId, senderId: alsoPopular.id, status: 'ACTIVE' },
    });

    const res = await app.inject({
      method: 'GET',
      url: '/recommendations',
      headers: authHeaders(cookie),
    });
    expect(res.statusCode).toBe(200);
    const { items } = res.json() as { items: RecItem[] };

    // The whole point: a brand-new account still sees something.
    expect(items.length).toBeGreaterThan(0);
    const ids = items.map((i) => i.senderId);
    expect(ids).toContain(popular.id);
    expect(ids).toContain(alsoPopular.id);

    // Backfill picks carry a positive popularity signal so the UI can label them,
    // and the more-subscribed sender sorts ahead of the less-subscribed one.
    const backfill = items.filter((i) => i.components.popularity > 0);
    expect(backfill.length).toBeGreaterThan(0);
    expect(ids.indexOf(popular.id)).toBeLessThan(ids.indexOf(alsoPopular.id));
  });

  it('floats a declared-interest category above a more-popular one for a cold-start user', async () => {
    const { cookie, userId } = await freshUser(app);
    // The user declared interest in finance at onboarding.
    await prisma.user.update({ where: { id: userId }, data: { interests: ['finance'] } });

    // A finance sender with a single subscriber, and a news sender that's more
    // popular. Categories are lowercase to match the declared-interest slug.
    const finance = await seedSender(prisma, { slug: 'the-ledger', category: 'finance' });
    const news = await seedSender(prisma, { slug: 'the-wire', category: 'news' });
    const fanA = await freshUser(app);
    await prisma.subscription.create({
      data: { userId: fanA.userId, senderId: finance.id, status: 'ACTIVE' },
    });
    for (let i = 0; i < 5; i++) {
      const other = await freshUser(app);
      await prisma.subscription.create({
        data: { userId: other.userId, senderId: news.id, status: 'ACTIVE' },
      });
    }

    const res = await app.inject({
      method: 'GET',
      url: '/recommendations',
      headers: authHeaders(cookie),
    });
    const { items } = res.json() as { items: RecItem[] };
    const ids = items.map((i) => i.senderId);

    // Despite news being the more-subscribed sender, the declared interest wins.
    expect(ids.indexOf(finance.id)).toBeGreaterThanOrEqual(0);
    expect(ids.indexOf(finance.id)).toBeLessThan(ids.indexOf(news.id));
    const financeItem = items.find((i) => i.senderId === finance.id)!;
    expect(financeItem.components.content).toBeGreaterThan(0);
  });

  it('excludes synthetic per-user senders and the user’s own subscriptions', async () => {
    const { cookie, userId } = await freshUser(app);

    const real = await seedSender(prisma, { slug: 'real-news', category: 'News' });
    const already = await seedSender(prisma, { slug: 'already-mine', category: 'Tech' });
    const synthetic = await seedSender(prisma, {
      slug: 'web-clips+someone',
      domain: 'web-clips.flimsi.local',
      category: 'web-clips',
    });

    // Give each a subscriber so popularity would surface them if not excluded.
    const other = await freshUser(app);
    for (const s of [real, already, synthetic]) {
      await prisma.subscription.create({
        data: { userId: other.userId, senderId: s.id, status: 'ACTIVE' },
      });
    }
    // The cold-start user already subscribes to `already`.
    await prisma.subscription.create({
      data: { userId, senderId: already.id, status: 'ACTIVE' },
    });

    const res = await app.inject({
      method: 'GET',
      url: '/recommendations',
      headers: authHeaders(cookie),
    });
    expect(res.statusCode).toBe(200);
    const { items } = res.json() as { items: RecItem[] };
    const ids = items.map((i) => i.senderId);

    expect(ids).toContain(real.id);
    expect(ids).not.toContain(synthetic.id); // synthetic *.flimsi.local sender
    expect(ids).not.toContain(already.id); // already subscribed
  });
});
