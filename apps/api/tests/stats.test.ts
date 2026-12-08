import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createTestServer } from './helpers/test-server.js';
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
    throw new Error(`register failed: ${res.statusCode} ${res.body}`);
  }
  const session = res.cookies.find((c) => c.name === SESSION_COOKIE);
  if (!session) throw new Error('no session cookie');
  const body = res.json() as { user: { id: string } };
  return { userId: body.user.id, cookie: session.value };
}

async function createSender(
  prisma: PrismaClient,
  overrides: Partial<{
    fromName: string;
    fromEmail: string;
    costCents: number | null;
    category: string;
  }> = {},
): Promise<string> {
  const sender = await prisma.newsletterSender.create({
    data: {
      fromName: overrides.fromName ?? 'News',
      fromEmail: overrides.fromEmail ?? `news-${Math.random().toString(36).slice(2, 10)}@x.com`,
      domain: 'x.com',
      costCents: overrides.costCents ?? null,
      category: overrides.category ?? null,
    },
  });
  return sender.id;
}

describe('stats and recommendations routes', () => {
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
    await prisma.userIssueEvent.deleteMany();
    await prisma.recommendationDismissal.deleteMany();
    await prisma.newsletterIssue.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.user.deleteMany();
  });

  describe('GET /stats', () => {
    it('returns 401 without a session cookie', async () => {
      const res = await app.inject({ method: 'GET', url: '/stats' });
      expect(res.statusCode).toBe(401);
    });

    it('returns hasAnyData=false for a brand-new user', async () => {
      const { cookie } = await registerAndLogin(app, 'fresh@example.com');
      const res = await app.inject({
        method: 'GET',
        url: '/stats',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as {
        hasAnyData: boolean;
        spend: { paidCount: number; freeCount: number };
        topSenders: unknown[];
      };
      expect(body.hasAnyData).toBe(false);
      expect(body.spend.paidCount).toBe(0);
      expect(body.spend.freeCount).toBe(0);
      expect(body.topSenders).toEqual([]);
    });

    it('aggregates spend, separating paid from free subscriptions', async () => {
      const { userId, cookie } = await registerAndLogin(app, 'spender@example.com');
      const paidA = await createSender(prisma, { fromName: 'Paid A', costCents: 1500 });
      const paidB = await createSender(prisma, { fromName: 'Paid B', costCents: 500 });
      const free = await createSender(prisma, { fromName: 'Free', costCents: 0 });
      const nullCost = await createSender(prisma, { fromName: 'Null', costCents: null });

      await prisma.subscription.createMany({
        data: [
          { userId, senderId: paidA },
          { userId, senderId: paidB },
          { userId, senderId: free },
          { userId, senderId: nullCost },
        ],
      });

      const res = await app.inject({
        method: 'GET',
        url: '/stats',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      const body = res.json() as {
        spend: {
          paidCount: number;
          freeCount: number;
          totalMonthlyCostCents: number;
          breakdown: Array<{ senderName: string; monthlyCostCents: number }>;
        };
        hasAnyData: boolean;
      };
      expect(body.spend.paidCount).toBe(2);
      expect(body.spend.freeCount).toBe(2);
      expect(body.spend.totalMonthlyCostCents).toBe(2000);
      expect(body.spend.breakdown[0]?.senderName).toBe('Paid A');
      expect(body.hasAnyData).toBe(true);
    });

    it('counts reading habits this month from READ events', async () => {
      const { userId, cookie } = await registerAndLogin(app, 'reader@example.com');
      const sender = await createSender(prisma);
      await prisma.subscription.create({ data: { userId, senderId: sender } });

      const issueA = await prisma.newsletterIssue.create({
        data: {
          senderId: sender,
          subject: 'A',
          htmlStorageKey: 'a',
          receivedAt: new Date(),
        },
      });
      const issueB = await prisma.newsletterIssue.create({
        data: {
          senderId: sender,
          subject: 'B',
          htmlStorageKey: 'b',
          receivedAt: new Date(),
        },
      });

      const now = new Date();
      const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 5));
      await prisma.userIssueEvent.createMany({
        data: [
          {
            userId,
            issueId: issueA.id,
            eventType: 'READ',
            readingSeconds: 120,
            occurredAt: monthStart,
          },
          {
            userId,
            issueId: issueB.id,
            eventType: 'READ',
            readingSeconds: 240,
            occurredAt: monthStart,
          },
        ],
      });

      const res = await app.inject({
        method: 'GET',
        url: '/stats',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      const body = res.json() as {
        reading: { issuesReadThisMonth: number; averageReadTimeSeconds: number | null };
      };
      expect(body.reading.issuesReadThisMonth).toBe(2);
      expect(body.reading.averageReadTimeSeconds).toBe(180);
    });

    it('ranks top senders by total reading time', async () => {
      const { userId, cookie } = await registerAndLogin(app, 'top@example.com');
      const a = await createSender(prisma, { fromName: 'Heavy' });
      const b = await createSender(prisma, { fromName: 'Light' });
      await prisma.subscription.createMany({
        data: [
          { userId, senderId: a },
          { userId, senderId: b },
        ],
      });

      const issueHeavy = await prisma.newsletterIssue.create({
        data: { senderId: a, subject: 'H', htmlStorageKey: 'h', receivedAt: new Date() },
      });
      const issueLight = await prisma.newsletterIssue.create({
        data: { senderId: b, subject: 'L', htmlStorageKey: 'l', receivedAt: new Date() },
      });

      const now = new Date();
      await prisma.userIssueEvent.createMany({
        data: [
          {
            userId,
            issueId: issueHeavy.id,
            eventType: 'READ',
            readingSeconds: 600,
            occurredAt: now,
          },
          {
            userId,
            issueId: issueLight.id,
            eventType: 'READ',
            readingSeconds: 60,
            occurredAt: now,
          },
        ],
      });

      const res = await app.inject({
        method: 'GET',
        url: '/stats',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      const body = res.json() as {
        topSenders: Array<{ senderName: string; totalReadingSeconds: number; sparkline: number[] }>;
      };
      expect(body.topSenders[0]?.senderName).toBe('Heavy');
      expect(body.topSenders[0]?.totalReadingSeconds).toBe(600);
      expect(body.topSenders[0]?.sparkline.length).toBe(12);
    });
  });

  describe('read pipeline: events posted via the API reach the aggregations', () => {
    async function setupIssue(email: string) {
      const { userId, cookie } = await registerAndLogin(app, email);
      const senderId = await createSender(prisma, { fromName: 'Pipeline Weekly' });
      await prisma.subscription.create({ data: { userId, senderId } });
      const issue = await prisma.newsletterIssue.create({
        data: { senderId, subject: 'P', htmlStorageKey: 'p', receivedAt: new Date() },
      });
      return { userId, cookie, senderId, issueId: issue.id };
    }

    it('counts an OPENED event (what the web reader sends) in /stats and /subscriptions', async () => {
      const { cookie, issueId } = await setupIssue('pipeline-open@example.com');

      const eventRes = await app.inject({
        method: 'POST',
        url: `/issues/${issueId}/events`,
        cookies: { [SESSION_COOKIE]: cookie },
        payload: { type: 'OPENED' },
      });
      expect(eventRes.statusCode).toBe(201);

      const statsRes = await app.inject({
        method: 'GET',
        url: '/stats',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      const stats = statsRes.json() as {
        reading: { issuesReadThisMonth: number };
        topSenders: Array<{ senderName: string; issuesRead: number }>;
      };
      expect(stats.reading.issuesReadThisMonth).toBe(1);
      expect(stats.topSenders).toHaveLength(1);
      expect(stats.topSenders[0]?.senderName).toBe('Pipeline Weekly');
      expect(stats.topSenders[0]?.issuesRead).toBe(1);

      const subsRes = await app.inject({
        method: 'GET',
        url: '/subscriptions',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      const subs = subsRes.json() as {
        subscriptions: Array<{ readRate: number | null; issuesReadLast90Days: number }>;
      };
      expect(subs.subscriptions).toHaveLength(1);
      expect(subs.subscriptions[0]?.issuesReadLast90Days).toBe(1);
      expect(subs.subscriptions[0]?.readRate).toBe(1);
    });

    it('does not double-count an issue that gets OPENED then READ', async () => {
      const { cookie, issueId } = await setupIssue('pipeline-both@example.com');

      for (const payload of [{ type: 'OPENED' }, { type: 'READ', readingSeconds: 90 }]) {
        const res = await app.inject({
          method: 'POST',
          url: `/issues/${issueId}/events`,
          cookies: { [SESSION_COOKIE]: cookie },
          payload,
        });
        expect(res.statusCode).toBe(201);
      }

      const statsRes = await app.inject({
        method: 'GET',
        url: '/stats',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      const stats = statsRes.json() as {
        reading: { issuesReadThisMonth: number; averageReadTimeSeconds: number | null };
        topSenders: Array<{ issuesRead: number; sparkline: number[] }>;
      };
      expect(stats.reading.issuesReadThisMonth).toBe(1);
      expect(stats.reading.averageReadTimeSeconds).toBe(90);
      expect(stats.topSenders[0]?.issuesRead).toBe(1);
      const sparkTotal = stats.topSenders[0]?.sparkline.reduce((a, b) => a + b, 0);
      expect(sparkTotal).toBe(1);
    });
  });
});
