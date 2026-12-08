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
  return { cookie: session.value, userId: (res.json() as { user: { id: string } }).user.id };
}

function authHeaders(cookie: string) {
  return { cookie: `${SESSION_COOKIE}=${cookie}` };
}

const rnd = () => Math.random().toString(36).slice(2, 10);

async function seedLibraryIssue(
  prisma: PrismaClient,
  userId: string,
  subject: string,
  snippet: string,
): Promise<string> {
  const sender = await prisma.newsletterSender.create({
    data: {
      fromEmail: `news-${rnd()}@example.com`,
      fromName: 'Market Notes',
      domain: 'example.com',
    },
  });
  await prisma.subscription.create({ data: { userId, senderId: sender.id, status: 'ACTIVE' } });
  const issue = await prisma.newsletterIssue.create({
    data: {
      senderId: sender.id,
      subject,
      snippet,
      htmlStorageKey: `issues/${rnd()}.html`,
      receivedAt: new Date(),
    },
  });
  return issue.id;
}

/** Open a conversation and ask one question, returning the conversation id. */
async function askOnce(app: FastifyInstance, cookie: string, content: string): Promise<string> {
  const created = await app.inject({
    method: 'POST',
    url: '/ask/conversations',
    headers: authHeaders(cookie),
    payload: { mode: 'library' },
  });
  const convoId = (created.json() as { id: string }).id;
  const asked = await app.inject({
    method: 'POST',
    url: `/ask/conversations/${convoId}/messages`,
    headers: authHeaders(cookie),
    payload: { content },
  });
  if (asked.statusCode !== 200) throw new Error(`ask failed: ${asked.statusCode} ${asked.body}`);
  return convoId;
}

async function cleanDb(prisma: PrismaClient): Promise<void> {
  await prisma.askMessage.deleteMany();
  await prisma.askConversation.deleteMany();
  await prisma.userIssueEvent.deleteMany();
  await prisma.newsletterIssue.deleteMany();
  await prisma.subscription.deleteMany();
  await prisma.newsletterSender.deleteMany();
  await prisma.user.deleteMany();
}

describe('ask routes', () => {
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

  beforeEach(() => cleanDb(prisma));

  it('requires auth', async () => {
    const res = await app.inject({ method: 'GET', url: '/ask/conversations' });
    expect(res.statusCode).toBe(401);
  });

  it('creates, lists, and fetches a conversation', async () => {
    const { cookie } = await freshUser(app);

    const created = await app.inject({
      method: 'POST',
      url: '/ask/conversations',
      headers: authHeaders(cookie),
      payload: { mode: 'library' },
    });
    expect(created.statusCode).toBe(201);
    const convo = created.json() as { id: string; mode: string; title: string | null };
    expect(convo.mode).toBe('library');
    expect(convo.title).toBeNull();

    // History lists chats, and a conversation with no turns was never a chat —
    // it's the debris a 429'd or failed first question leaves behind. Fetchable
    // by id, absent from the list.
    const list = await app.inject({
      method: 'GET',
      url: '/ask/conversations',
      headers: authHeaders(cookie),
    });
    expect((list.json() as { conversations: unknown[] }).conversations).toHaveLength(0);

    const detail = await app.inject({
      method: 'GET',
      url: `/ask/conversations/${convo.id}`,
      headers: authHeaders(cookie),
    });
    expect((detail.json() as { messages: unknown[] }).messages).toEqual([]);
  });

  it('lists a conversation once it has a turn', async () => {
    const { cookie, userId } = await freshUser(app);
    await seedLibraryIssue(prisma, userId, 'Inflation update', 'The Fed raised rates.');
    const convoId = await askOnce(app, cookie, 'what about inflation?');

    const list = await app.inject({
      method: 'GET',
      url: '/ask/conversations',
      headers: authHeaders(cookie),
    });
    const { conversations } = list.json() as {
      conversations: { id: string; title: string | null }[];
    };
    expect(conversations.map((c) => c.id)).toEqual([convoId]);
    expect(conversations[0]!.title).toBe('what about inflation?');
  });

  it('deletes a conversation and its turns', async () => {
    const { cookie, userId } = await freshUser(app);
    await seedLibraryIssue(prisma, userId, 'Inflation update', 'The Fed raised rates.');
    const convoId = await askOnce(app, cookie, 'what about inflation?');
    expect(await prisma.askMessage.count({ where: { conversationId: convoId } })).toBe(2);

    const res = await app.inject({
      method: 'DELETE',
      url: `/ask/conversations/${convoId}`,
      headers: authHeaders(cookie),
    });
    expect(res.statusCode).toBe(204);

    // The turns go with it via the FK cascade — no orphaned rows.
    expect(await prisma.askMessage.count({ where: { conversationId: convoId } })).toBe(0);
    expect(await prisma.askConversation.count({ where: { id: convoId } })).toBe(0);

    const detail = await app.inject({
      method: 'GET',
      url: `/ask/conversations/${convoId}`,
      headers: authHeaders(cookie),
    });
    expect(detail.statusCode).toBe(404);
  });

  it("refuses to delete another user's conversation, and leaves it intact", async () => {
    const a = await freshUser(app);
    const b = await freshUser(app);
    await seedLibraryIssue(prisma, a.userId, 'Inflation update', 'The Fed raised rates.');
    const convoId = await askOnce(app, a.cookie, 'what about inflation?');

    const res = await app.inject({
      method: 'DELETE',
      url: `/ask/conversations/${convoId}`,
      headers: authHeaders(b.cookie),
    });
    // 404, not 403 — a wrong guess must not confirm the conversation exists.
    expect(res.statusCode).toBe(404);
    expect(await prisma.askConversation.count({ where: { id: convoId } })).toBe(1);
  });

  it('404s deleting an unknown conversation, and 401s unauthenticated', async () => {
    const { cookie } = await freshUser(app);
    const missing = await app.inject({
      method: 'DELETE',
      url: '/ask/conversations/does-not-exist',
      headers: authHeaders(cookie),
    });
    expect(missing.statusCode).toBe(404);

    const anon = await app.inject({ method: 'DELETE', url: '/ask/conversations/anything' });
    expect(anon.statusCode).toBe(401);
  });

  it("404s on another user's conversation", async () => {
    const a = await freshUser(app);
    const b = await freshUser(app);
    const created = await app.inject({
      method: 'POST',
      url: '/ask/conversations',
      headers: authHeaders(a.cookie),
      payload: { mode: 'library' },
    });
    const id = (created.json() as { id: string }).id;
    const res = await app.inject({
      method: 'GET',
      url: `/ask/conversations/${id}`,
      headers: authHeaders(b.cookie),
    });
    expect(res.statusCode).toBe(404);
  });

  it('streams a retrieval-only preview (SSE) when the key is unset, and persists both turns', async () => {
    const { cookie, userId } = await freshUser(app);
    await seedLibraryIssue(
      prisma,
      userId,
      'Inflation update',
      'The Fed raised rates to fight inflation.',
    );

    const created = await app.inject({
      method: 'POST',
      url: '/ask/conversations',
      headers: authHeaders(cookie),
      payload: { mode: 'library' },
    });
    const convoId = (created.json() as { id: string }).id;

    const res = await app.inject({
      method: 'POST',
      url: `/ask/conversations/${convoId}/messages`,
      headers: authHeaders(cookie),
      payload: { content: 'what about inflation?' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/event-stream');
    expect(res.body).toContain('event: sources');
    expect(res.body).toContain('event: warming_up');
    expect(res.body).toContain('event: done');
    expect(res.body).toContain('Inflation update'); // the cited issue

    const detail = await app.inject({
      method: 'GET',
      url: `/ask/conversations/${convoId}`,
      headers: authHeaders(cookie),
    });
    const parsed = detail.json() as {
      title: string;
      messages: { role: string; content: string; citations: unknown[] }[];
    };
    expect(parsed.title).toBe('what about inflation?');
    expect(parsed.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(parsed.messages[0]!.content).toBe('what about inflation?');
    expect(parsed.messages[1]!.content).toBe(''); // no answer generated pre-key
    expect(parsed.messages[1]!.citations.length).toBeGreaterThan(0);
  });

  /**
   * The reported bug, at the route level: "hello" used to run retrieval, and on
   * a new account the welcome issue was the only thing it could return — so the
   * grounding contract obliged the model to summarise the onboarding email.
   *
   * The seeded subject has to contain the greeting for this to bite. An issue
   * about inflation is not retrieved by "hello" whether or not the skip works,
   * so asserting zero citations against one would pass for the wrong reason —
   * verified by reverting the skip and watching the test stay green. "Hello
   * from the team" is what the real welcome issue looks like, and it is a live
   * keyword match, so a citation here means retrieval ran.
   */
  it('skips retrieval for a greeting, even when an issue matches the greeting', async () => {
    const { cookie, userId } = await freshUser(app);
    await seedLibraryIssue(prisma, userId, 'Hello from the team', 'Hello and welcome aboard.');

    const created = await app.inject({
      method: 'POST',
      url: '/ask/conversations',
      headers: authHeaders(cookie),
      payload: { mode: 'library' },
    });
    const convoId = (created.json() as { id: string }).id;

    const res = await app.inject({
      method: 'POST',
      url: `/ask/conversations/${convoId}/messages`,
      headers: authHeaders(cookie),
      payload: { content: 'hello' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('event: sources');
    expect(res.body).toContain('"citations":[]');
    expect(res.body).toContain('"kind":"social"');
    // The matching issue must not have been handed to the model at all.
    expect(res.body).not.toContain('Hello from the team');

    const detail = await app.inject({
      method: 'GET',
      url: `/ask/conversations/${convoId}`,
      headers: authHeaders(cookie),
    });
    const parsed = detail.json() as { messages: { citations: unknown[] }[] };
    expect(parsed.messages[1]!.citations).toEqual([]);
  });

  /**
   * The kill switch, on the surface that degrades rather than 503s. A
   * credentialled deploy with AI_ENABLED=false must serve the same
   * retrieval-only preview as an uncredentialled one.
   *
   * The absent `event: token` is what carries this test: the route only reaches
   * the model behind `isAskConfigured`, so no tokens means no request was built.
   */
  it('serves the warming-up preview when AI_ENABLED is false despite a credential', async () => {
    const disabled = await createTestServer({
      prisma,
      config: { ANTHROPIC_API_KEY: 'test-key', AI_ENABLED: false },
    });
    const { cookie, userId } = await freshUser(disabled);
    await seedLibraryIssue(
      prisma,
      userId,
      'Inflation update',
      'The Fed raised rates to fight inflation.',
    );

    const created = await disabled.inject({
      method: 'POST',
      url: '/ask/conversations',
      headers: authHeaders(cookie),
      payload: { mode: 'library' },
    });
    const convoId = (created.json() as { id: string }).id;

    const res = await disabled.inject({
      method: 'POST',
      url: `/ask/conversations/${convoId}/messages`,
      headers: authHeaders(cookie),
      payload: { content: 'what about inflation?' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('event: sources');
    expect(res.body).toContain('event: warming_up');
    expect(res.body).not.toContain('event: token');
    expect(res.body).toContain('event: done');
    await disabled.close();
  });

  it('enforces the per-user daily message cap (429)', async () => {
    const limited = await createTestServer({ prisma, config: { ASK_DAILY_MESSAGE_LIMIT: 1 } });
    try {
      const { cookie } = await freshUser(limited);
      const created = await limited.inject({
        method: 'POST',
        url: '/ask/conversations',
        headers: authHeaders(cookie),
        payload: { mode: 'library' },
      });
      const convoId = (created.json() as { id: string }).id;

      const first = await limited.inject({
        method: 'POST',
        url: `/ask/conversations/${convoId}/messages`,
        headers: authHeaders(cookie),
        payload: { content: 'first question' },
      });
      expect(first.statusCode).toBe(200);

      const second = await limited.inject({
        method: 'POST',
        url: `/ask/conversations/${convoId}/messages`,
        headers: authHeaders(cookie),
        payload: { content: 'second question' },
      });
      expect(second.statusCode).toBe(429);
    } finally {
      await limited.close();
    }
  });
});
