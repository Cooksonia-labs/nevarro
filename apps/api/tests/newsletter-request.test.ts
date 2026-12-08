import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';

const SESSION_COOKIE = 'flimsi_session';
let prisma: Awaited<ReturnType<typeof setupTestDb>>;
let app: FastifyInstance;

beforeAll(async () => {
  prisma = await setupTestDb();
  app = await createTestServer({ prisma });
});

afterAll(async () => {
  await app.close();
  await teardownTestDb();
});

beforeEach(async () => {
  await prisma.newsletterRequest.deleteMany();
  await prisma.user.deleteMany();
});

async function register(email: string, admin = false) {
  const res = await app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: { email, password: 'strong-pw-1234' },
  });
  if (res.statusCode !== 201) throw new Error(`register failed: ${res.statusCode} ${res.body}`);
  const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE)!.value;
  const userId = (res.json() as { user: { id: string } }).user.id;
  if (admin) await prisma.user.update({ where: { id: userId }, data: { isAdmin: true } });
  return { userId, cookie };
}

describe('newsletter requests', () => {
  it('queues a user request for an uncarried newsletter', async () => {
    const { userId, cookie } = await register('reader@example.com');

    const res = await app.inject({
      method: 'POST',
      url: '/newsletter-requests',
      headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
      payload: { query: 'The Generalist', note: 'saw it on X' },
    });

    expect(res.statusCode).toBe(201);
    const row = await prisma.newsletterRequest.findFirstOrThrow();
    expect(row.query).toBe('The Generalist');
    expect(row.note).toBe('saw it on X');
    expect(row.userId).toBe(userId);
    expect(row.handled).toBe(false);
  });

  it('validates a non-empty query', async () => {
    const { cookie } = await register('reader@example.com');
    const res = await app.inject({
      method: 'POST',
      url: '/newsletter-requests',
      headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
      payload: { query: '   ' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('lists the queue for an admin (unhandled first) and 403s a non-admin', async () => {
    const reader = await register('reader@example.com');
    await app.inject({
      method: 'POST',
      url: '/newsletter-requests',
      headers: { cookie: `${SESSION_COOKIE}=${reader.cookie}` },
      payload: { query: 'Money Stuff' },
    });

    const forbidden = await app.inject({
      method: 'GET',
      url: '/admin/newsletter-requests',
      headers: { cookie: `${SESSION_COOKIE}=${reader.cookie}` },
    });
    expect(forbidden.statusCode).toBe(403);

    const admin = await register('admin@example.com', true);
    const res = await app.inject({
      method: 'GET',
      url: '/admin/newsletter-requests',
      headers: { cookie: `${SESSION_COOKIE}=${admin.cookie}` },
    });
    expect(res.statusCode).toBe(200);
    const items = (res.json() as { items: Array<{ query: string; handled: boolean }> }).items;
    expect(items).toHaveLength(1);
    expect(items[0]!.query).toBe('Money Stuff');
  });

  it('marks a request handled and 404s an unknown id', async () => {
    const reader = await register('reader@example.com');
    await app.inject({
      method: 'POST',
      url: '/newsletter-requests',
      headers: { cookie: `${SESSION_COOKIE}=${reader.cookie}` },
      payload: { query: 'Lenny’s Newsletter' },
    });
    const row = await prisma.newsletterRequest.findFirstOrThrow();
    const admin = await register('admin@example.com', true);
    const headers = { cookie: `${SESSION_COOKIE}=${admin.cookie}` };

    const ok = await app.inject({
      method: 'PATCH',
      url: `/admin/newsletter-requests/${row.id}`,
      headers,
      payload: { handled: true },
    });
    expect(ok.statusCode).toBe(204);
    expect(
      (await prisma.newsletterRequest.findUniqueOrThrow({ where: { id: row.id } })).handled,
    ).toBe(true);

    const missing = await app.inject({
      method: 'PATCH',
      url: '/admin/newsletter-requests/does-not-exist',
      headers,
      payload: { handled: true },
    });
    expect(missing.statusCode).toBe(404);
  });
});
