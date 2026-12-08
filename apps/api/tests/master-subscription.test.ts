import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';

const SESSION_COOKIE = 'flimsi_session';
let prisma: Awaited<ReturnType<typeof setupTestDb>>;
let app: FastifyInstance | undefined;

beforeAll(async () => {
  prisma = await setupTestDb();
});

afterAll(async () => {
  await teardownTestDb();
});

beforeEach(async () => {
  await prisma.masterSubscription.deleteMany();
  await prisma.newsletterSender.deleteMany();
  await prisma.user.deleteMany();
});

afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function makeApp(sentinelFirstName?: string): Promise<FastifyInstance> {
  app = await createTestServer({
    prisma,
    config: sentinelFirstName ? { SENTINEL_FIRST_NAME: sentinelFirstName } : {},
  });
  return app;
}

async function register(instance: FastifyInstance, email: string, admin = false) {
  const res = await instance.inject({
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

describe('POST /admin/senders', () => {
  it('registers a sender and a master-subscription using the configured sentinel', async () => {
    const instance = await makeApp('Zzsentinel');
    const { cookie } = await register(instance, 'admin@example.com', true);

    const res = await instance.inject({
      method: 'POST',
      url: '/admin/senders',
      headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
      payload: { fromEmail: 'weekly@substack.com', fromName: 'The Weekly' },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json() as { senderId: string; masterSubscriptionId: string };
    expect(body.senderId).toBeTruthy();

    const sender = await prisma.newsletterSender.findUniqueOrThrow({
      where: { fromEmail: 'weekly@substack.com' },
    });
    expect(sender.domain).toBe('substack.com');

    const master = await prisma.masterSubscription.findUniqueOrThrow({
      where: { senderId: sender.id },
    });
    expect(master.sentinelFirstName).toBe('Zzsentinel');
    expect(master.sentinelLastName).toBeNull();
    expect(master.status).toBe('ACTIVE');
  });

  it('lets the request body override the sentinel', async () => {
    const instance = await makeApp('Zzsentinel');
    const { cookie } = await register(instance, 'admin@example.com', true);

    await instance.inject({
      method: 'POST',
      url: '/admin/senders',
      headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
      payload: {
        fromEmail: 'x@substack.com',
        fromName: 'X',
        sentinelFirstName: 'Qxfirst',
        sentinelLastName: 'Wvlast',
      },
    });

    const sender = await prisma.newsletterSender.findUniqueOrThrow({
      where: { fromEmail: 'x@substack.com' },
    });
    const master = await prisma.masterSubscription.findUniqueOrThrow({
      where: { senderId: sender.id },
    });
    expect(master.sentinelFirstName).toBe('Qxfirst');
    expect(master.sentinelLastName).toBe('Wvlast');
  });

  it('is idempotent — re-registering updates rather than duplicates', async () => {
    const instance = await makeApp('Zzsentinel');
    const { cookie } = await register(instance, 'admin@example.com', true);
    const headers = { cookie: `${SESSION_COOKIE}=${cookie}` };

    const first = await instance.inject({
      method: 'POST',
      url: '/admin/senders',
      headers,
      payload: { fromEmail: 'dup@substack.com', fromName: 'Dup', sentinelFirstName: 'One' },
    });
    const second = await instance.inject({
      method: 'POST',
      url: '/admin/senders',
      headers,
      payload: { fromEmail: 'dup@substack.com', fromName: 'Dup', sentinelFirstName: 'Two' },
    });

    expect((first.json() as { senderId: string }).senderId).toBe(
      (second.json() as { senderId: string }).senderId,
    );
    expect(await prisma.newsletterSender.count()).toBe(1);
    expect(await prisma.masterSubscription.count()).toBe(1);
    const master = await prisma.masterSubscription.findFirstOrThrow();
    expect(master.sentinelFirstName).toBe('Two');
  });

  it('rejects a non-admin with 403', async () => {
    const instance = await makeApp('Zzsentinel');
    const { cookie } = await register(instance, 'user@example.com', false);

    const res = await instance.inject({
      method: 'POST',
      url: '/admin/senders',
      headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
      payload: { fromEmail: 'weekly@substack.com', fromName: 'The Weekly' },
    });
    expect(res.statusCode).toBe(403);
    expect(await prisma.newsletterSender.count()).toBe(0);
  });

  it('400s when no sentinel is provided and none is configured', async () => {
    const instance = await makeApp(); // no SENTINEL_FIRST_NAME
    const { cookie } = await register(instance, 'admin@example.com', true);

    const res = await instance.inject({
      method: 'POST',
      url: '/admin/senders',
      headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
      payload: { fromEmail: 'weekly@substack.com', fromName: 'The Weekly' },
    });
    expect(res.statusCode).toBe(400);
    expect(await prisma.masterSubscription.count()).toBe(0);
  });
});
