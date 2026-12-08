import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient, User } from '@prisma/client';
import { createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';

const SESSION_COOKIE = 'flimsi_session';

interface SeededUser {
  user: User;
  cookie: string;
}

async function registerAndLogin(app: FastifyInstance, email: string): Promise<SeededUser> {
  const res = await app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: { email, password: 'strong-pw-1234' },
  });
  if (res.statusCode !== 201) {
    throw new Error(`register failed for ${email}: ${res.statusCode} ${res.body}`);
  }
  const session = res.cookies.find((c) => c.name === SESSION_COOKIE);
  if (!session) throw new Error('no session cookie set');
  const body = res.json() as { user: { id: string } };
  return { user: { id: body.user.id } as User, cookie: session.value };
}

async function createSender(
  prisma: PrismaClient,
  overrides: Partial<{
    fromEmail: string;
    fromName: string;
    domain: string;
    costCents: number;
    category: string;
  }>,
): Promise<string> {
  const sender = await prisma.newsletterSender.create({
    data: {
      fromEmail:
        overrides.fromEmail ?? `news-${Math.random().toString(36).slice(2, 10)}@example.com`,
      fromName: overrides.fromName ?? 'News Daily',
      domain: overrides.domain ?? 'example.com',
      costCents: overrides.costCents ?? null,
      category: overrides.category ?? null,
    },
  });
  return sender.id;
}

async function createIssue(
  prisma: PrismaClient,
  senderId: string,
  receivedAt: Date,
  subject = 'Test issue',
  snippet: string | null = 'A short preview',
): Promise<string> {
  const issue = await prisma.newsletterIssue.create({
    data: {
      senderId,
      subject,
      snippet,
      htmlStorageKey: `issues/${Math.random().toString(36).slice(2)}.html`,
      receivedAt,
    },
  });
  return issue.id;
}

describe('issues routes', () => {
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
    // Order matters: events → issues → subscriptions → senders → users.
    await prisma.userIssueEvent.deleteMany();
    await prisma.share.deleteMany();
    await prisma.newsletterIssue.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.user.deleteMany();
  });

  describe('GET /issues', () => {
    it('returns 401 without a session cookie', async () => {
      const res = await app.inject({ method: 'GET', url: '/issues' });
      expect(res.statusCode).toBe(401);
    });

    it('returns an empty inbox for a user with no subscriptions', async () => {
      const { cookie } = await registerAndLogin(app, 'alice@example.com');

      const res = await app.inject({
        method: 'GET',
        url: '/issues',
        cookies: { [SESSION_COOKIE]: cookie },
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ items: [], nextCursor: null });
    });

    it('only returns issues for senders the user is subscribed to', async () => {
      const alice = await registerAndLogin(app, 'alice@example.com');
      const bob = await registerAndLogin(app, 'bob@example.com');

      const subscribedSender = await createSender(prisma, { fromName: 'Subscribed' });
      const otherSender = await createSender(prisma, { fromName: 'Not Subscribed' });

      await prisma.subscription.create({
        data: { userId: alice.user.id, senderId: subscribedSender },
      });
      await prisma.subscription.create({
        data: { userId: bob.user.id, senderId: otherSender },
      });

      await createIssue(prisma, subscribedSender, new Date('2026-05-01T10:00:00Z'), 'Visible');
      await createIssue(prisma, otherSender, new Date('2026-05-02T10:00:00Z'), 'Hidden');

      const res = await app.inject({
        method: 'GET',
        url: '/issues',
        cookies: { [SESSION_COOKIE]: alice.cookie },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json() as { items: Array<{ subject: string }> };
      expect(body.items).toHaveLength(1);
      expect(body.items[0]?.subject).toBe('Visible');
    });

    it('orders by receivedAt desc, then id desc, and paginates with cursor', async () => {
      const { user, cookie } = await registerAndLogin(app, 'alice@example.com');
      const sender = await createSender(prisma, {});
      await prisma.subscription.create({ data: { userId: user.id, senderId: sender } });

      // 5 issues across 3 distinct timestamps to exercise both sort keys.
      const base = new Date('2026-05-10T00:00:00Z').getTime();
      const ids: string[] = [];
      for (let i = 0; i < 5; i++) {
        // Two issues share the latest timestamp to force the secondary sort.
        const ts = i < 2 ? base : base - i * 60_000;
        ids.push(await createIssue(prisma, sender, new Date(ts), `Issue ${i}`));
      }

      const firstPage = await app.inject({
        method: 'GET',
        url: '/issues?limit=2',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      expect(firstPage.statusCode).toBe(200);
      const page1 = firstPage.json() as {
        items: Array<{ id: string; receivedAt: string }>;
        nextCursor: string | null;
      };
      expect(page1.items).toHaveLength(2);
      expect(page1.nextCursor).toBeTruthy();

      // First two items share a timestamp → secondary id-desc sort applies.
      expect(page1.items[0]?.receivedAt).toBe(page1.items[1]?.receivedAt);
      expect(page1.items[0]!.id > page1.items[1]!.id).toBe(true);

      const secondPage = await app.inject({
        method: 'GET',
        url: `/issues?limit=2&cursor=${encodeURIComponent(page1.nextCursor!)}`,
        cookies: { [SESSION_COOKIE]: cookie },
      });
      const page2 = secondPage.json() as {
        items: Array<{ id: string }>;
        nextCursor: string | null;
      };
      expect(page2.items).toHaveLength(2);

      const overlap = page2.items.filter((it) => page1.items.some((p1) => p1.id === it.id));
      expect(overlap).toHaveLength(0);
    });

    it('default inbox filter hides archived, snoozed, and unsubscribed issues', async () => {
      const { user, cookie } = await registerAndLogin(app, 'alice@example.com');
      const sender = await createSender(prisma, {});
      await prisma.subscription.create({ data: { userId: user.id, senderId: sender } });

      const unreadId = await createIssue(
        prisma,
        sender,
        new Date('2026-05-01T10:00:00Z'),
        'Unread',
      );
      const archivedId = await createIssue(
        prisma,
        sender,
        new Date('2026-05-02T10:00:00Z'),
        'Archived',
      );
      const snoozedId = await createIssue(
        prisma,
        sender,
        new Date('2026-05-03T10:00:00Z'),
        'Snoozed',
      );

      await prisma.userIssueEvent.createMany({
        data: [
          {
            userId: user.id,
            issueId: archivedId,
            eventType: 'ARCHIVED',
            occurredAt: new Date('2026-05-02T11:00:00Z'),
          },
          {
            userId: user.id,
            issueId: snoozedId,
            eventType: 'SNOOZED',
            occurredAt: new Date('2026-05-03T11:00:00Z'),
          },
        ],
      });

      const inbox = await app.inject({
        method: 'GET',
        url: '/issues',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      const body = inbox.json() as { items: Array<{ id: string; subject: string }> };
      expect(body.items.map((i) => i.id)).toEqual([unreadId]);
    });

    it('filter=saved returns only saved issues', async () => {
      const { user, cookie } = await registerAndLogin(app, 'alice@example.com');
      const sender = await createSender(prisma, {});
      await prisma.subscription.create({ data: { userId: user.id, senderId: sender } });

      const savedId = await createIssue(prisma, sender, new Date('2026-05-01T10:00:00Z'), 'Saved');
      await createIssue(prisma, sender, new Date('2026-05-02T10:00:00Z'), 'Unsaved');

      await prisma.userIssueEvent.create({
        data: {
          userId: user.id,
          issueId: savedId,
          eventType: 'SAVED',
          occurredAt: new Date('2026-05-01T11:00:00Z'),
        },
      });

      const res = await app.inject({
        method: 'GET',
        url: '/issues?filter=saved',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      const body = res.json() as { items: Array<{ id: string; state: string }> };
      expect(body.items).toHaveLength(1);
      expect(body.items[0]?.id).toBe(savedId);
      expect(body.items[0]?.state).toBe('saved');
    });

    it('computes cost-per-read for a paid sub with >= 3 opens this month', async () => {
      const { user, cookie } = await registerAndLogin(app, 'alice@example.com');
      const sender = await createSender(prisma, { costCents: 1500 }); // $15/mo
      await prisma.subscription.create({ data: { userId: user.id, senderId: sender } });

      const ids: string[] = [];
      for (let i = 0; i < 3; i++) {
        ids.push(
          await createIssue(prisma, sender, new Date(`2026-05-0${i + 1}T10:00:00Z`), `P${i}`),
        );
      }
      // Opens must land in the current month for the metric to count them.
      await prisma.userIssueEvent.createMany({
        data: ids.map((issueId) => ({
          userId: user.id,
          issueId,
          eventType: 'OPENED' as const,
          occurredAt: new Date(),
        })),
      });

      const res = await app.inject({
        method: 'GET',
        url: '/issues',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      const body = res.json() as { items: Array<{ costPerRead: number | null }> };
      expect(body.items).toHaveLength(3);
      for (const item of body.items) expect(item.costPerRead).toBeCloseTo(5); // $15 / 3 reads
    });

    it('omits cost-per-read below the 3-open threshold and for free subs', async () => {
      const { user, cookie } = await registerAndLogin(app, 'alice@example.com');

      // Paid, but only 2 opens this month → below the honesty threshold.
      const paid = await createSender(prisma, { costCents: 1500, fromEmail: 'paid@example.com' });
      await prisma.subscription.create({ data: { userId: user.id, senderId: paid } });
      const paidIds = [
        await createIssue(prisma, paid, new Date('2026-05-01T10:00:00Z'), 'P1'),
        await createIssue(prisma, paid, new Date('2026-05-02T10:00:00Z'), 'P2'),
      ];

      // Free sender with plenty of opens → never a cost-per-read.
      const free = await createSender(prisma, { fromEmail: 'free@example.com' });
      await prisma.subscription.create({ data: { userId: user.id, senderId: free } });
      const freeIds: string[] = [];
      for (let i = 0; i < 3; i++) {
        freeIds.push(
          await createIssue(prisma, free, new Date(`2026-05-0${i + 1}T09:00:00Z`), `F${i}`),
        );
      }

      await prisma.userIssueEvent.createMany({
        data: [...paidIds, ...freeIds].map((issueId) => ({
          userId: user.id,
          issueId,
          eventType: 'OPENED' as const,
          occurredAt: new Date(),
        })),
      });

      const res = await app.inject({
        method: 'GET',
        url: '/issues',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      const body = res.json() as { items: Array<{ costPerRead: number | null }> };
      expect(body.items.length).toBeGreaterThan(0);
      for (const item of body.items) expect(item.costPerRead).toBeNull();
    });

    it('filter=unread returns only unread issues', async () => {
      const { user, cookie } = await registerAndLogin(app, 'alice@example.com');
      const sender = await createSender(prisma, {});
      await prisma.subscription.create({ data: { userId: user.id, senderId: sender } });

      const readId = await createIssue(prisma, sender, new Date('2026-05-01T10:00:00Z'), 'Read');
      await createIssue(prisma, sender, new Date('2026-05-02T10:00:00Z'), 'Fresh');
      await prisma.userIssueEvent.create({
        data: {
          userId: user.id,
          issueId: readId,
          eventType: 'READ',
          occurredAt: new Date('2026-05-01T11:00:00Z'),
        },
      });

      const res = await app.inject({
        method: 'GET',
        url: '/issues?filter=unread',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      const body = res.json() as { items: Array<{ subject: string; state: string }> };
      expect(body.items.map((i) => i.subject)).toEqual(['Fresh']);
      expect(body.items[0]?.state).toBe('unread');
    });

    it('filter=today returns only issues received today', async () => {
      const { user, cookie } = await registerAndLogin(app, 'alice@example.com');
      const sender = await createSender(prisma, {});
      await prisma.subscription.create({ data: { userId: user.id, senderId: sender } });

      await createIssue(prisma, sender, new Date(Date.now() - 3 * 86_400_000), 'Old');
      await createIssue(prisma, sender, new Date(), 'Fresh today');

      const res = await app.inject({
        method: 'GET',
        url: '/issues?filter=today',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      expect((res.json() as { items: { subject: string }[] }).items.map((i) => i.subject)).toEqual([
        'Fresh today',
      ]);
    });

    it('sort=oldest returns issues oldest-first', async () => {
      const { user, cookie } = await registerAndLogin(app, 'alice@example.com');
      const sender = await createSender(prisma, {});
      await prisma.subscription.create({ data: { userId: user.id, senderId: sender } });

      await createIssue(prisma, sender, new Date('2026-05-01T10:00:00Z'), 'First');
      await createIssue(prisma, sender, new Date('2026-05-03T10:00:00Z'), 'Third');
      await createIssue(prisma, sender, new Date('2026-05-02T10:00:00Z'), 'Second');

      const res = await app.inject({
        method: 'GET',
        url: '/issues?sort=oldest',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      expect((res.json() as { items: { subject: string }[] }).items.map((i) => i.subject)).toEqual([
        'First',
        'Second',
        'Third',
      ]);
    });

    it('category restricts results to senders in that category', async () => {
      const { user, cookie } = await registerAndLogin(app, 'alice@example.com');
      const tech = await createSender(prisma, { fromName: 'Tech', category: 'tech' });
      const finance = await createSender(prisma, { fromName: 'Finance', category: 'finance' });
      await prisma.subscription.create({ data: { userId: user.id, senderId: tech } });
      await prisma.subscription.create({ data: { userId: user.id, senderId: finance } });

      await createIssue(prisma, tech, new Date('2026-05-01T10:00:00Z'), 'Tech news');
      await createIssue(prisma, finance, new Date('2026-05-02T10:00:00Z'), 'Finance news');

      const res = await app.inject({
        method: 'GET',
        url: '/issues?category=tech',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      expect((res.json() as { items: { subject: string }[] }).items.map((i) => i.subject)).toEqual([
        'Tech news',
      ]);
    });

    it('filters by subscription folder and tag', async () => {
      const { user, cookie } = await registerAndLogin(app, 'alice@example.com');
      const newsSender = await createSender(prisma, { fromName: 'News' });
      const techSender = await createSender(prisma, { fromName: 'Tech' });

      await prisma.subscription.create({
        data: { userId: user.id, senderId: newsSender, folder: 'morning', tags: ['daily'] },
      });
      await prisma.subscription.create({
        data: { userId: user.id, senderId: techSender, folder: 'work', tags: ['weekly'] },
      });

      await createIssue(prisma, newsSender, new Date('2026-05-01T10:00:00Z'), 'Morning news');
      await createIssue(prisma, techSender, new Date('2026-05-02T10:00:00Z'), 'Tech weekly');

      const folderRes = await app.inject({
        method: 'GET',
        url: '/issues?folder=morning',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      expect(
        (folderRes.json() as { items: { subject: string }[] }).items.map((i) => i.subject),
      ).toEqual(['Morning news']);

      const tagRes = await app.inject({
        method: 'GET',
        url: '/issues?tag=weekly',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      expect(
        (tagRes.json() as { items: { subject: string }[] }).items.map((i) => i.subject),
      ).toEqual(['Tech weekly']);
    });

    it('search matches subject and snippet, case-insensitive', async () => {
      const { user, cookie } = await registerAndLogin(app, 'alice@example.com');
      const sender = await createSender(prisma, {});
      await prisma.subscription.create({ data: { userId: user.id, senderId: sender } });

      await createIssue(
        prisma,
        sender,
        new Date('2026-05-01T10:00:00Z'),
        'Crypto regulation update',
        'SEC moves',
      );
      await createIssue(
        prisma,
        sender,
        new Date('2026-05-02T10:00:00Z'),
        'Football scores',
        'NFL recap',
      );

      const res = await app.inject({
        method: 'GET',
        url: '/issues?search=CRYPTO',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      const body = res.json() as { items: { subject: string }[] };
      expect(body.items.map((i) => i.subject)).toEqual(['Crypto regulation update']);
    });

    it('keeps the search filter across cursor pages', async () => {
      const { user, cookie } = await registerAndLogin(app, 'alice@example.com');
      const sender = await createSender(prisma, {});
      await prisma.subscription.create({ data: { userId: user.id, senderId: sender } });

      // Interleave matching and non-matching issues so page 2 would surface
      // non-matches if the cursor clause dropped the search clause.
      for (let i = 0; i < 6; i++) {
        await createIssue(
          prisma,
          sender,
          new Date(`2026-05-0${i + 1}T10:00:00Z`),
          i % 2 === 0 ? `Crypto brief ${i}` : `Football recap ${i}`,
        );
      }

      const page1 = await app.inject({
        method: 'GET',
        url: '/issues?search=crypto&limit=2',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      const body1 = page1.json() as { items: { subject: string }[]; nextCursor: string | null };
      expect(body1.items).toHaveLength(2);
      expect(body1.items.every((i) => i.subject.includes('Crypto'))).toBe(true);
      expect(body1.nextCursor).not.toBeNull();

      const page2 = await app.inject({
        method: 'GET',
        url: `/issues?search=crypto&limit=2&cursor=${encodeURIComponent(body1.nextCursor!)}`,
        cookies: { [SESSION_COOKIE]: cookie },
      });
      const body2 = page2.json() as { items: { subject: string }[] };
      // Before the fix, the cursor's OR overwrote the search OR and this
      // page contained the Football issues.
      expect(body2.items.length).toBeGreaterThan(0);
      expect(body2.items.every((i) => i.subject.includes('Crypto'))).toBe(true);
    });

    it('derives state from events with archived/snoozed/saved/unsubscribed precedence over read', async () => {
      const { user, cookie } = await registerAndLogin(app, 'alice@example.com');
      const sender = await createSender(prisma, {});
      await prisma.subscription.create({ data: { userId: user.id, senderId: sender } });

      const issueId = await createIssue(prisma, sender, new Date('2026-05-01T10:00:00Z'));

      // Read first, then saved — saved should win.
      await prisma.userIssueEvent.create({
        data: {
          userId: user.id,
          issueId,
          eventType: 'READ',
          occurredAt: new Date('2026-05-01T10:30:00Z'),
        },
      });
      await prisma.userIssueEvent.create({
        data: {
          userId: user.id,
          issueId,
          eventType: 'SAVED',
          occurredAt: new Date('2026-05-01T11:00:00Z'),
        },
      });

      const res = await app.inject({
        method: 'GET',
        url: '/issues?filter=all',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      const body = res.json() as { items: { state: string }[] };
      expect(body.items[0]?.state).toBe('saved');
    });
  });

  describe('POST /issues/:id/events', () => {
    it('returns 401 without a session cookie', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/issues/some-id/events',
        payload: { type: 'SAVED' },
      });
      expect(res.statusCode).toBe(401);
    });

    it('returns 404 when the issue does not exist', async () => {
      const { cookie } = await registerAndLogin(app, 'alice@example.com');
      const res = await app.inject({
        method: 'POST',
        url: '/issues/does-not-exist/events',
        cookies: { [SESSION_COOKIE]: cookie },
        payload: { type: 'SAVED' },
      });
      expect(res.statusCode).toBe(404);
    });

    it('returns 404 when the user has no subscription for the issue sender', async () => {
      const alice = await registerAndLogin(app, 'alice@example.com');
      await registerAndLogin(app, 'bob@example.com');

      const sender = await createSender(prisma, {});
      // Alice is NOT subscribed.
      const issueId = await createIssue(prisma, sender, new Date('2026-05-01T10:00:00Z'));

      const res = await app.inject({
        method: 'POST',
        url: `/issues/${issueId}/events`,
        cookies: { [SESSION_COOKIE]: alice.cookie },
        payload: { type: 'SAVED' },
      });
      expect(res.statusCode).toBe(404);
    });

    it('records a SAVED event and returns 201', async () => {
      const { user, cookie } = await registerAndLogin(app, 'alice@example.com');
      const sender = await createSender(prisma, {});
      await prisma.subscription.create({ data: { userId: user.id, senderId: sender } });
      const issueId = await createIssue(prisma, sender, new Date('2026-05-01T10:00:00Z'));

      const res = await app.inject({
        method: 'POST',
        url: `/issues/${issueId}/events`,
        cookies: { [SESSION_COOKIE]: cookie },
        payload: { type: 'SAVED' },
      });

      expect(res.statusCode).toBe(201);
      const body = res.json() as { issueId: string; eventType: string };
      expect(body.issueId).toBe(issueId);
      expect(body.eventType).toBe('SAVED');

      const stored = await prisma.userIssueEvent.findFirst({
        where: { userId: user.id, issueId },
      });
      expect(stored?.eventType).toBe('SAVED');
    });

    it('records a READ event with readingSeconds', async () => {
      const { user, cookie } = await registerAndLogin(app, 'alice@example.com');
      const sender = await createSender(prisma, {});
      await prisma.subscription.create({ data: { userId: user.id, senderId: sender } });
      const issueId = await createIssue(prisma, sender, new Date('2026-05-01T10:00:00Z'));

      const res = await app.inject({
        method: 'POST',
        url: `/issues/${issueId}/events`,
        cookies: { [SESSION_COOKIE]: cookie },
        payload: { type: 'READ', readingSeconds: 142 },
      });

      expect(res.statusCode).toBe(201);
      const stored = await prisma.userIssueEvent.findFirst({
        where: { userId: user.id, issueId, eventType: 'READ' },
      });
      expect(stored?.readingSeconds).toBe(142);
    });

    it('UNSUBSCRIBED event pauses delivery without claiming the publisher accepted', async () => {
      const { user, cookie } = await registerAndLogin(app, 'alice@example.com');
      const sender = await createSender(prisma, {});
      await prisma.subscription.create({ data: { userId: user.id, senderId: sender } });
      const issueId = await createIssue(prisma, sender, new Date('2026-05-01T10:00:00Z'));

      const res = await app.inject({
        method: 'POST',
        url: `/issues/${issueId}/events`,
        cookies: { [SESSION_COOKIE]: cookie },
        payload: { type: 'UNSUBSCRIBED' },
      });

      expect(res.statusCode).toBe(201);
      const sub = await prisma.subscription.findUnique({
        where: { userId_senderId: { userId: user.id, senderId: sender } },
      });
      // Delivery stops either way (the feed refresh selects on ACTIVE), but this
      // event never contacts the publisher, so it must not report that it did.
      expect(sub?.status).toBe('PAUSED');
      expect(sub?.status).not.toBe('UNSUBSCRIBED');
      expect(sub?.unsubState).toBe('NONE');
    });

    it('does not demote a subscription the cascade already confirmed', async () => {
      const { user, cookie } = await registerAndLogin(app, 'alice@example.com');
      const sender = await createSender(prisma, {});
      await prisma.subscription.create({
        data: {
          userId: user.id,
          senderId: sender,
          status: 'UNSUBSCRIBED',
          unsubState: 'UNSUBSCRIBED',
        },
      });
      const issueId = await createIssue(prisma, sender, new Date('2026-05-01T10:00:00Z'));

      await app.inject({
        method: 'POST',
        url: `/issues/${issueId}/events`,
        cookies: { [SESSION_COOKIE]: cookie },
        payload: { type: 'UNSUBSCRIBED' },
      });

      const sub = await prisma.subscription.findUnique({
        where: { userId_senderId: { userId: user.id, senderId: sender } },
      });
      expect(sub?.status).toBe('UNSUBSCRIBED');
    });

    it('rejects an unknown event type with 400', async () => {
      const { user, cookie } = await registerAndLogin(app, 'alice@example.com');
      const sender = await createSender(prisma, {});
      await prisma.subscription.create({ data: { userId: user.id, senderId: sender } });
      const issueId = await createIssue(prisma, sender, new Date('2026-05-01T10:00:00Z'));

      const res = await app.inject({
        method: 'POST',
        url: `/issues/${issueId}/events`,
        cookies: { [SESSION_COOKIE]: cookie },
        payload: { type: 'NONSENSE' },
      });
      expect(res.statusCode).toBe(400);
    });

    it('rejects negative readingSeconds with 400', async () => {
      const { user, cookie } = await registerAndLogin(app, 'alice@example.com');
      const sender = await createSender(prisma, {});
      await prisma.subscription.create({ data: { userId: user.id, senderId: sender } });
      const issueId = await createIssue(prisma, sender, new Date('2026-05-01T10:00:00Z'));

      const res = await app.inject({
        method: 'POST',
        url: `/issues/${issueId}/events`,
        cookies: { [SESSION_COOKIE]: cookie },
        payload: { type: 'READ', readingSeconds: -1 },
      });
      expect(res.statusCode).toBe(400);
    });
  });

  describe('GET /issues?senderId', () => {
    it('restricts the inbox to a single sender', async () => {
      const { user, cookie } = await registerAndLogin(app, 'alice@example.com');
      const a = await createSender(prisma, { fromName: 'Alpha', domain: 'alpha.example' });
      const b = await createSender(prisma, { fromName: 'Beta', domain: 'beta.example' });
      await prisma.subscription.create({ data: { userId: user.id, senderId: a } });
      await prisma.subscription.create({ data: { userId: user.id, senderId: b } });
      const aIssue = await createIssue(prisma, a, new Date('2026-05-01T10:00:00Z'), 'From Alpha');
      await createIssue(prisma, b, new Date('2026-05-02T10:00:00Z'), 'From Beta');

      const res = await app.inject({
        method: 'GET',
        url: `/issues?senderId=${a}`,
        cookies: { [SESSION_COOKIE]: cookie },
      });
      const body = res.json() as { items: Array<{ id: string }> };
      expect(body.items.map((i) => i.id)).toEqual([aIssue]);
    });
  });

  describe('GET /issues/counts', () => {
    it('counts issues per folder', async () => {
      const { user, cookie } = await registerAndLogin(app, 'alice@example.com');
      const sender = await createSender(prisma, {});
      await prisma.subscription.create({ data: { userId: user.id, senderId: sender } });
      await createIssue(prisma, sender, new Date('2026-05-01T10:00:00Z'), 'Unread');
      const savedId = await createIssue(prisma, sender, new Date('2026-05-02T10:00:00Z'), 'Saved');
      const archivedId = await createIssue(
        prisma,
        sender,
        new Date('2026-05-03T10:00:00Z'),
        'Arch',
      );
      await prisma.userIssueEvent.createMany({
        data: [
          { userId: user.id, issueId: savedId, eventType: 'SAVED', occurredAt: new Date() },
          { userId: user.id, issueId: archivedId, eventType: 'ARCHIVED', occurredAt: new Date() },
        ],
      });

      const res = await app.inject({
        method: 'GET',
        url: '/issues/counts',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      expect(res.statusCode).toBe(200);
      const counts = res.json() as Record<string, number>;
      expect(counts.all).toBe(3);
      expect(counts.saved).toBe(1);
      expect(counts.archived).toBe(1);
      expect(counts.unread).toBe(1);
      expect(counts.inbox).toBe(2); // unread + saved (archived excluded)
    });
  });

  describe('POST /issues/read-all', () => {
    it('marks every unread inbox issue read and is idempotent', async () => {
      const { user, cookie } = await registerAndLogin(app, 'alice@example.com');
      const sender = await createSender(prisma, {});
      await prisma.subscription.create({ data: { userId: user.id, senderId: sender } });
      await createIssue(prisma, sender, new Date('2026-05-01T10:00:00Z'), 'One');
      await createIssue(prisma, sender, new Date('2026-05-02T10:00:00Z'), 'Two');

      const first = await app.inject({
        method: 'POST',
        url: '/issues/read-all',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      expect(first.statusCode).toBe(200);
      expect((first.json() as { marked: number }).marked).toBe(2);

      // Counts now show zero unread; a second call is a no-op.
      const counts = await app.inject({
        method: 'GET',
        url: '/issues/counts',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      expect((counts.json() as { unread: number }).unread).toBe(0);

      const second = await app.inject({
        method: 'POST',
        url: '/issues/read-all',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      expect((second.json() as { marked: number }).marked).toBe(0);
    });
  });
});
