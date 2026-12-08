import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createCapturingEmailTransport, createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import type { Config } from '../src/config.js';
import { FEEDBACK_MESSAGE_MAX } from '../src/schemas/feedback.js';
import type { EmailTransport } from '../src/services/email-transport.js';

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

describe('product feedback routes', () => {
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
    await prisma.productFeedback.deleteMany();
    await prisma.userIssueEvent.deleteMany();
    await prisma.newsletterIssue.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.user.deleteMany();
  });

  it('rejects an unauthenticated submission', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/feedback',
      payload: { category: 'IDEA', message: 'hi' },
    });
    expect(res.statusCode).toBe(401);
  });

  it('stores a valid submission', async () => {
    const { cookie, userId } = await freshUser(app);
    const res = await app.inject({
      method: 'POST',
      url: '/feedback',
      headers: authHeaders(cookie),
      payload: { category: 'BUG', message: 'The archive button is finicky' },
    });
    expect(res.statusCode).toBe(201);

    const rows = await prisma.productFeedback.findMany({ where: { userId } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.category).toBe('BUG');
    expect(rows[0]!.message).toBe('The archive button is finicky');
    expect(rows[0]!.handled).toBe(false);
  });

  it('rejects an empty message', async () => {
    const { cookie } = await freshUser(app);
    const res = await app.inject({
      method: 'POST',
      url: '/feedback',
      headers: authHeaders(cookie),
      payload: { category: 'IDEA', message: '   ' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('accepts a submission of exactly the maximum length', async () => {
    const { cookie, userId } = await freshUser(app);
    const message = 'a'.repeat(FEEDBACK_MESSAGE_MAX);
    const res = await app.inject({
      method: 'POST',
      url: '/feedback',
      headers: authHeaders(cookie),
      payload: { category: 'IDEA', message },
    });
    expect(res.statusCode).toBe(201);

    const rows = await prisma.productFeedback.findMany({ where: { userId } });
    expect(rows[0]!.message).toHaveLength(FEEDBACK_MESSAGE_MAX);
  });

  it('rejects a submission one character over the maximum, and stores nothing', async () => {
    const { cookie, userId } = await freshUser(app);
    const res = await app.inject({
      method: 'POST',
      url: '/feedback',
      headers: authHeaders(cookie),
      payload: { category: 'IDEA', message: 'a'.repeat(FEEDBACK_MESSAGE_MAX + 1) },
    });
    expect(res.statusCode).toBe(400);

    // The point of the limit: an over-length body is refused whole, never
    // truncated to fit. A silently clipped row would look like a success.
    const rows = await prisma.productFeedback.findMany({ where: { userId } });
    expect(rows).toHaveLength(0);
  });

  it('counts the limit after trimming, so surrounding whitespace cannot push it over', async () => {
    const { cookie } = await freshUser(app);
    const res = await app.inject({
      method: 'POST',
      url: '/feedback',
      headers: authHeaders(cookie),
      payload: { category: 'IDEA', message: `\n\n  ${'a'.repeat(FEEDBACK_MESSAGE_MAX)}  \n` },
    });
    expect(res.statusCode).toBe(201);
  });

  it('forbids non-admins from the review list', async () => {
    const { cookie } = await freshUser(app);
    const res = await app.inject({
      method: 'GET',
      url: '/admin/feedback',
      headers: authHeaders(cookie),
    });
    expect(res.statusCode).toBe(403);
  });

  it('lets an admin list and mark submissions handled', async () => {
    const submitter = await freshUser(app);
    await app.inject({
      method: 'POST',
      url: '/feedback',
      headers: authHeaders(submitter.cookie),
      payload: { category: 'IDEA', message: 'Add a dark reader theme' },
    });

    const admin = await freshUser(app);
    await prisma.user.update({ where: { id: admin.userId }, data: { isAdmin: true } });

    const list = await app.inject({
      method: 'GET',
      url: '/admin/feedback',
      headers: authHeaders(admin.cookie),
    });
    expect(list.statusCode).toBe(200);
    const { items } = list.json() as {
      items: {
        id: string;
        category: string;
        message: string;
        handled: boolean;
        user: { email: string };
      }[];
    };
    expect(items).toHaveLength(1);
    expect(items[0]!.category).toBe('IDEA');
    expect(items[0]!.message).toBe('Add a dark reader theme');
    expect(items[0]!.user.email).toContain('@example.com');
    expect(items[0]!.handled).toBe(false);

    const id = items[0]!.id;
    const patch = await app.inject({
      method: 'PATCH',
      url: `/admin/feedback/${id}`,
      headers: authHeaders(admin.cookie),
      payload: { handled: true },
    });
    expect(patch.statusCode).toBe(204);
    const row = await prisma.productFeedback.findUnique({ where: { id } });
    expect(row!.handled).toBe(true);
  });

  it('404s when marking an unknown submission', async () => {
    const admin = await freshUser(app);
    await prisma.user.update({ where: { id: admin.userId }, data: { isAdmin: true } });
    const res = await app.inject({
      method: 'PATCH',
      url: '/admin/feedback/does-not-exist',
      headers: authHeaders(admin.cookie),
      payload: { handled: true },
    });
    expect(res.statusCode).toBe(404);
  });

  it('rejects an admin patch with no fields', async () => {
    const admin = await freshUser(app);
    await prisma.user.update({ where: { id: admin.userId }, data: { isAdmin: true } });
    const res = await app.inject({
      method: 'PATCH',
      url: '/admin/feedback/whatever',
      headers: authHeaders(admin.cookie),
      payload: {},
    });
    expect(res.statusCode).toBe(400);
  });

  describe('triage state stays private to the admin', () => {
    async function submit(cookie: string, message: string) {
      const res = await app.inject({
        method: 'POST',
        url: '/feedback',
        headers: authHeaders(cookie),
        payload: { category: 'IDEA', message },
      });
      return (res.json() as { id: string }).id;
    }

    // Feedback is a one-way channel: there is no submitter-facing tracker, so
    // status/reply can never turn into a roadmap the product owes anyone.
    it('exposes no read side for the submitter', async () => {
      const user = await freshUser(app);
      await submit(user.cookie, 'is anyone reading this');

      const res = await app.inject({
        method: 'GET',
        url: '/feedback',
        headers: authHeaders(user.cookie),
      });
      expect(res.statusCode).toBe(404);
    });

    it('clears a note and its timestamp together', async () => {
      const user = await freshUser(app);
      const id = await submit(user.cookie, 'never mind');
      const admin = await freshUser(app);
      await prisma.user.update({ where: { id: admin.userId }, data: { isAdmin: true } });

      await app.inject({
        method: 'PATCH',
        url: `/admin/feedback/${id}`,
        headers: authHeaders(admin.cookie),
        payload: { reply: 'on it' },
      });
      await app.inject({
        method: 'PATCH',
        url: `/admin/feedback/${id}`,
        headers: authHeaders(admin.cookie),
        payload: { reply: null },
      });

      const row = await prisma.productFeedback.findUnique({ where: { id } });
      expect(row!.reply).toBeNull();
      expect(row!.repliedAt).toBeNull();
    });

    it('leaves status untouched when only the triage flag moves', async () => {
      const user = await freshUser(app);
      const id = await submit(user.cookie, 'quietly triaged');
      const admin = await freshUser(app);
      await prisma.user.update({ where: { id: admin.userId }, data: { isAdmin: true } });

      await app.inject({
        method: 'PATCH',
        url: `/admin/feedback/${id}`,
        headers: authHeaders(admin.cookie),
        payload: { handled: true },
      });

      const row = await prisma.productFeedback.findUnique({ where: { id } });
      expect(row!.handled).toBe(true);
      expect(row!.status).toBe('RECEIVED');
    });
  });

  describe('forwarding to the private inbox', () => {
    const INBOX = 'feedback@nevarroapp.test';
    const servers: FastifyInstance[] = [];

    async function serverWith(
      transport: EmailTransport,
      config: Partial<Config> = {},
    ): Promise<FastifyInstance> {
      const instance = await createTestServer({ prisma, emailTransport: transport, config });
      servers.push(instance);
      return instance;
    }

    afterAll(async () => {
      await Promise.all(servers.map((s) => s.close()));
    });

    it('forwards a submission to the configured address', async () => {
      const transport = createCapturingEmailTransport();
      const server = await serverWith(transport, { FEEDBACK_INBOX_ADDRESS: INBOX });
      const user = await freshUser(server);
      // Registration sends a welcome email through this same transport; drop it
      // so what follows is only what the feedback route sent.
      transport.sent.length = 0;

      const res = await server.inject({
        method: 'POST',
        url: '/feedback',
        headers: authHeaders(user.cookie),
        payload: { category: 'BUG', message: 'Archive is finicky' },
      });
      expect(res.statusCode).toBe(201);

      expect(transport.sent).toHaveLength(1);
      expect(transport.sent[0]!.to).toBe(INBOX);
      expect(transport.sent[0]!.html).toContain('Archive is finicky');
      // Reply-To is the submitter so answering the notification reaches them.
      expect(transport.sent[0]!.replyTo).toMatch(/@example\.com$/);
    });

    it('stores the submission but sends nothing when no address is configured', async () => {
      const transport = createCapturingEmailTransport();
      const server = await serverWith(transport);
      const user = await freshUser(server);
      transport.sent.length = 0; // drop the registration welcome email

      const res = await server.inject({
        method: 'POST',
        url: '/feedback',
        headers: authHeaders(user.cookie),
        payload: { category: 'IDEA', message: 'before the address exists' },
      });

      expect(res.statusCode).toBe(201);
      expect(transport.sent).toHaveLength(0);
      const rows = await prisma.productFeedback.findMany({ where: { userId: user.userId } });
      expect(rows).toHaveLength(1);
    });

    // The DB row is the source of truth. A dead mail path must never turn a
    // stored submission into a 500 — the user would retry and we'd collect
    // duplicates of something we already have.
    it('still stores and 201s when the transport throws', async () => {
      const exploding: EmailTransport = {
        delivers: true,
        async send() {
          throw new Error('postmark is down');
        },
      };
      const server = await serverWith(exploding, { FEEDBACK_INBOX_ADDRESS: INBOX });
      const user = await freshUser(server);

      const res = await server.inject({
        method: 'POST',
        url: '/feedback',
        headers: authHeaders(user.cookie),
        payload: { category: 'OTHER', message: 'survives a dead mailer' },
      });

      expect(res.statusCode).toBe(201);
      const rows = await prisma.productFeedback.findMany({ where: { userId: user.userId } });
      expect(rows).toHaveLength(1);
      expect(rows[0]!.message).toBe('survives a dead mailer');
    });
  });
});
