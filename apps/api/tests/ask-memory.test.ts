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

const authHeaders = (cookie: string) => ({ cookie: `${SESSION_COOKIE}=${cookie}` });

describe('ask memory routes', () => {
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
    await prisma.askMemory.deleteMany();
    await prisma.user.deleteMany();
  });

  async function seed(userId: string, key: string, value: string) {
    return prisma.askMemory.create({ data: { userId, kind: 'CONTEXT', key, value } });
  }

  it('requires auth', async () => {
    expect((await app.inject({ method: 'GET', url: '/ask/memories' })).statusCode).toBe(401);
  });

  it('lists the reader’s memories, newest first', async () => {
    const { cookie, userId } = await freshUser(app);
    await seed(userId, 'job', 'Trades credit.');
    await seed(userId, 'length', 'Prefers short answers.');

    const res = await app.inject({
      method: 'GET',
      url: '/ask/memories',
      headers: authHeaders(cookie),
    });
    expect(res.statusCode).toBe(200);
    const { memories } = res.json() as { memories: { value: string; kind: string }[] };
    expect(memories).toHaveLength(2);
    expect(memories[0]!.value).toBe('Prefers short answers.');
    expect(memories[0]!.kind).toBe('CONTEXT');
  });

  // `key` is an internal dedupe identity, not something to explain to a reader.
  it('never returns the internal key', async () => {
    const { cookie, userId } = await freshUser(app);
    await seed(userId, 'job', 'Trades credit.');

    const res = await app.inject({
      method: 'GET',
      url: '/ask/memories',
      headers: authHeaders(cookie),
    });
    expect(res.body).not.toContain('"key"');
    expect(res.body).toContain('Trades credit.');
  });

  it('shows a reader only their own memories', async () => {
    const a = await freshUser(app);
    const b = await freshUser(app);
    await seed(a.userId, 'job', 'A’s fact.');

    const res = await app.inject({
      method: 'GET',
      url: '/ask/memories',
      headers: authHeaders(b.cookie),
    });
    expect((res.json() as { memories: unknown[] }).memories).toEqual([]);
  });

  it('forgets one memory', async () => {
    const { cookie, userId } = await freshUser(app);
    const kept = await seed(userId, 'job', 'Trades credit.');
    const doomed = await seed(userId, 'length', 'Prefers short answers.');

    const res = await app.inject({
      method: 'DELETE',
      url: `/ask/memories/${doomed.id}`,
      headers: authHeaders(cookie),
    });
    expect(res.statusCode).toBe(204);
    expect(await prisma.askMemory.findMany({ where: { userId } })).toHaveLength(1);
    expect((await prisma.askMemory.findUnique({ where: { id: kept.id } }))?.id).toBe(kept.id);
  });

  /**
   * Ownership lives in the delete's `where`, so there is no window between a
   * check and the write. 404 rather than 403 so a wrong guess cannot confirm
   * that someone else's memory exists.
   */
  it('404s on another reader’s memory and leaves it in place', async () => {
    const a = await freshUser(app);
    const b = await freshUser(app);
    const theirs = await seed(a.userId, 'job', 'A’s fact.');

    const res = await app.inject({
      method: 'DELETE',
      url: `/ask/memories/${theirs.id}`,
      headers: authHeaders(b.cookie),
    });
    expect(res.statusCode).toBe(404);
    expect(await prisma.askMemory.findUnique({ where: { id: theirs.id } })).not.toBeNull();
  });

  it('404s on an unknown id', async () => {
    const { cookie } = await freshUser(app);
    const res = await app.inject({
      method: 'DELETE',
      url: '/ask/memories/does-not-exist',
      headers: authHeaders(cookie),
    });
    expect(res.statusCode).toBe(404);
  });

  it('forgets everything for one reader without touching another’s', async () => {
    const a = await freshUser(app);
    const b = await freshUser(app);
    await seed(a.userId, 'job', 'A’s fact.');
    await seed(b.userId, 'job', 'B’s fact.');

    const res = await app.inject({
      method: 'DELETE',
      url: '/ask/memories',
      headers: authHeaders(a.cookie),
    });
    expect(res.statusCode).toBe(204);
    expect(await prisma.askMemory.findMany({ where: { userId: a.userId } })).toEqual([]);
    expect(await prisma.askMemory.findMany({ where: { userId: b.userId } })).toHaveLength(1);
  });

  // Deleting an account already relies on prisma.user.delete() cascading
  // everything owned away; memories must not be the row that blocks it.
  it('cascades away when the account is deleted', async () => {
    const { userId } = await freshUser(app);
    await seed(userId, 'job', 'Trades credit.');
    await prisma.user.delete({ where: { id: userId } });
    expect(await prisma.askMemory.findMany({ where: { userId } })).toEqual([]);
  });
});
