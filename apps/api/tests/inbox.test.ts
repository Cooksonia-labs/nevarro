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

async function createSender(prisma: PrismaClient, fromName: string): Promise<string> {
  const sender = await prisma.newsletterSender.create({
    data: {
      fromEmail: `news-${Math.random().toString(36).slice(2, 10)}@example.com`,
      fromName,
      domain: 'example.com',
    },
  });
  return sender.id;
}

async function subscribe(prisma: PrismaClient, userId: string, senderId: string): Promise<void> {
  await prisma.subscription.create({ data: { userId, senderId, status: 'ACTIVE' } });
}

async function createIssue(
  prisma: PrismaClient,
  senderId: string,
  receivedAt: Date,
): Promise<string> {
  const issue = await prisma.newsletterIssue.create({
    data: {
      senderId,
      subject: `Issue ${Math.random().toString(36).slice(2, 8)}`,
      snippet: 'preview',
      htmlStorageKey: `issues/${Math.random().toString(36).slice(2)}.html`,
      receivedAt,
    },
  });
  return issue.id;
}

async function readEvent(prisma: PrismaClient, userId: string, issueId: string): Promise<void> {
  await prisma.userIssueEvent.create({
    data: { userId, issueId, eventType: 'READ', readingSeconds: 180, occurredAt: new Date() },
  });
}

describe('inbox taste agent routes', () => {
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
    await prisma.inboxPickFeedback.deleteMany();
    await prisma.userIssueEvent.deleteMany();
    await prisma.newsletterIssue.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.user.deleteMany();
  });

  it('returns 401 without a session', async () => {
    const res = await app.inject({ method: 'GET', url: '/inbox/top-pick' });
    expect(res.statusCode).toBe(401);
  });

  it('returns null when there are no subscriptions', async () => {
    const { cookie } = await freshUser(app);
    const res = await app.inject({
      method: 'GET',
      url: '/inbox/top-pick',
      headers: authHeaders(cookie),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toBeNull();
  });

  it('returns null on cold start (unread issues but no reading history)', async () => {
    const { cookie, userId } = await freshUser(app);
    const sender = await createSender(prisma, 'Cold Start Weekly');
    await subscribe(prisma, userId, sender);
    await createIssue(prisma, sender, new Date());
    const res = await app.inject({
      method: 'GET',
      url: '/inbox/top-pick',
      headers: authHeaders(cookie),
    });
    expect(res.json()).toBeNull();
  });

  it('picks the unread issue from the sender the user actually reads', async () => {
    const { cookie, userId } = await freshUser(app);
    const loved = await createSender(prisma, 'Stratechery');
    const meh = await createSender(prisma, 'Random Digest');
    await subscribe(prisma, userId, loved);
    await subscribe(prisma, userId, meh);

    // Affinity for `loved` via a READ on an older (now non-unread) issue.
    const old = await createIssue(prisma, loved, new Date(Date.now() - 7 * 86_400_000));
    await readEvent(prisma, userId, old);

    const fromLoved = await createIssue(prisma, loved, new Date());
    await createIssue(prisma, meh, new Date());

    const res = await app.inject({
      method: 'GET',
      url: '/inbox/top-pick',
      headers: authHeaders(cookie),
    });
    const pick = res.json() as {
      issueId: string;
      sender: { fromName: string };
      reason: string;
    } | null;
    expect(pick).not.toBeNull();
    expect(pick!.issueId).toBe(fromLoved);
    expect(pick!.sender.fromName).toBe('Stratechery');
    expect(pick!.reason).toMatch(/Stratechery/);
  });

  it('hides an issue after a dismiss', async () => {
    const { cookie, userId } = await freshUser(app);
    const loved = await createSender(prisma, 'Stratechery');
    await subscribe(prisma, userId, loved);
    const old = await createIssue(prisma, loved, new Date(Date.now() - 7 * 86_400_000));
    await readEvent(prisma, userId, old);
    const a = await createIssue(prisma, loved, new Date());
    const b = await createIssue(prisma, loved, new Date(Date.now() - 60_000));

    const first = (
      await app.inject({ method: 'GET', url: '/inbox/top-pick', headers: authHeaders(cookie) })
    ).json() as { issueId: string };
    expect([a, b]).toContain(first.issueId);

    const dismiss = await app.inject({
      method: 'POST',
      url: '/inbox/top-pick/feedback',
      headers: authHeaders(cookie),
      payload: { issueId: first.issueId, verdict: 'dismiss' },
    });
    expect(dismiss.statusCode).toBe(204);

    const second = (
      await app.inject({ method: 'GET', url: '/inbox/top-pick', headers: authHeaders(cookie) })
    ).json() as { issueId: string };
    expect(second.issueId).not.toBe(first.issueId);
  });

  describe('GET /inbox/suggestions', () => {
    type Suggestion = {
      id: string;
      subject: string;
      reason: string;
      state: string;
      sender: { fromName: string };
    };

    async function getSuggestions(cookie: string, limit?: number): Promise<Suggestion[]> {
      const res = await app.inject({
        method: 'GET',
        url: `/inbox/suggestions${limit != null ? `?limit=${limit}` : ''}`,
        headers: authHeaders(cookie),
      });
      expect(res.statusCode).toBe(200);
      return res.json() as Suggestion[];
    }

    it('returns 401 without a session', async () => {
      const res = await app.inject({ method: 'GET', url: '/inbox/suggestions' });
      expect(res.statusCode).toBe(401);
    });

    it('returns an empty list when there are no subscriptions', async () => {
      const { cookie } = await freshUser(app);
      expect(await getSuggestions(cookie)).toEqual([]);
    });

    it('returns an empty list on cold start (no reading history)', async () => {
      const { cookie, userId } = await freshUser(app);
      const sender = await createSender(prisma, 'Cold Start Weekly');
      await subscribe(prisma, userId, sender);
      await createIssue(prisma, sender, new Date());
      expect(await getSuggestions(cookie)).toEqual([]);
    });

    it('ranks unread issues from read senders, as full rows with a reason', async () => {
      const { cookie, userId } = await freshUser(app);
      const loved = await createSender(prisma, 'Stratechery');
      const meh = await createSender(prisma, 'Random Digest');
      await subscribe(prisma, userId, loved);
      await subscribe(prisma, userId, meh);

      // Affinity for `loved` via a READ on an older (now non-unread) issue.
      const old = await createIssue(prisma, loved, new Date(Date.now() - 7 * 86_400_000));
      await readEvent(prisma, userId, old);

      const a = await createIssue(prisma, loved, new Date());
      const b = await createIssue(prisma, loved, new Date(Date.now() - 60_000));
      await createIssue(prisma, meh, new Date()); // no signal — excluded

      const suggestions = await getSuggestions(cookie);
      expect(suggestions.map((s) => s.id).sort()).toEqual([a, b].sort());
      // Every returned row is a signal-backed pick from the read sender…
      for (const s of suggestions) {
        expect(s.sender.fromName).toBe('Stratechery');
        expect(s.state).toBe('unread');
        expect(s.reason).toMatch(/Stratechery/);
        expect(typeof s.subject).toBe('string');
      }
    });

    it('respects the limit', async () => {
      const { cookie, userId } = await freshUser(app);
      const loved = await createSender(prisma, 'Stratechery');
      await subscribe(prisma, userId, loved);
      const old = await createIssue(prisma, loved, new Date(Date.now() - 7 * 86_400_000));
      await readEvent(prisma, userId, old);
      for (let i = 0; i < 4; i++) {
        await createIssue(prisma, loved, new Date(Date.now() - i * 60_000));
      }
      expect(await getSuggestions(cookie, 2)).toHaveLength(2);
    });

    it('drops a dismissed issue from suggestions', async () => {
      const { cookie, userId } = await freshUser(app);
      const loved = await createSender(prisma, 'Stratechery');
      await subscribe(prisma, userId, loved);
      const old = await createIssue(prisma, loved, new Date(Date.now() - 7 * 86_400_000));
      await readEvent(prisma, userId, old);
      const a = await createIssue(prisma, loved, new Date());
      await createIssue(prisma, loved, new Date(Date.now() - 60_000));

      await app.inject({
        method: 'POST',
        url: '/inbox/top-pick/feedback',
        headers: authHeaders(cookie),
        payload: { issueId: a, verdict: 'dismiss' },
      });

      const suggestions = await getSuggestions(cookie);
      expect(suggestions.map((s) => s.id)).not.toContain(a);
    });
  });
});
