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
    throw new Error(`register failed for ${email}: ${res.statusCode} ${res.body}`);
  }
  const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE)?.value;
  if (!cookie) throw new Error('no session cookie');
  const body = res.json() as { user: { id: string } };
  return { userId: body.user.id, cookie };
}

async function registerMobile(
  app: FastifyInstance,
  email: string,
): Promise<{ userId: string; token: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/auth/register',
    headers: { 'x-client-type': 'mobile' },
    payload: { email, password: 'strong-pw-1234' },
  });
  if (res.statusCode !== 201) {
    throw new Error(`mobile register failed for ${email}: ${res.statusCode} ${res.body}`);
  }
  expect(res.cookies.find((c) => c.name === SESSION_COOKIE)).toBeUndefined();
  const body = res.json() as { user: { id: string }; token: string };
  expect(typeof body.token).toBe('string');
  return { userId: body.user.id, token: body.token };
}

describe('mobile auth + notification routes', () => {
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
    await prisma.pushToken.deleteMany();
    await prisma.userNotificationPreference.deleteMany();
    await prisma.userIssueEvent.deleteMany();
    await prisma.share.deleteMany();
    await prisma.newsletterIssue.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.user.deleteMany();
  });

  describe('mobile auth flow', () => {
    it('returns token in body and no cookie when x-client-type is mobile', async () => {
      const { token } = await registerMobile(app, 'alice@example.com');
      // token should authenticate /auth/me via Authorization header
      const me = await app.inject({
        method: 'GET',
        url: '/auth/me',
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(me.statusCode).toBe(200);
      expect((me.json() as { email: string }).email).toBe('alice@example.com');
    });

    it('login returns token for mobile clients', async () => {
      await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { email: 'bob@example.com', password: 'strong-pw-1234' },
      });
      const res = await app.inject({
        method: 'POST',
        url: '/auth/login',
        headers: { 'x-client-type': 'mobile' },
        payload: { email: 'bob@example.com', password: 'strong-pw-1234' },
      });
      expect(res.statusCode).toBe(200);
      expect(res.cookies.find((c) => c.name === SESSION_COOKIE)).toBeUndefined();
      const body = res.json() as { token: string; user: { email: string } };
      expect(body.token).toBeTruthy();
      expect(body.user.email).toBe('bob@example.com');
    });

    it('returns 401 for Bearer token with invalid signature', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/auth/me',
        headers: { Authorization: 'Bearer not-a-real-token' },
      });
      expect(res.statusCode).toBe(401);
    });
  });

  describe('GET /settings/notifications', () => {
    it('defaults to notifyOnNewIssues: false', async () => {
      const { cookie } = await registerAndLogin(app, 'alice@example.com');
      const res = await app.inject({
        method: 'GET',
        url: '/settings/notifications',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ notifyOnNewIssues: false });
    });

    it('requires auth', async () => {
      const res = await app.inject({ method: 'GET', url: '/settings/notifications' });
      expect(res.statusCode).toBe(401);
    });
  });

  describe('PUT /settings/notifications', () => {
    it('upserts the preference', async () => {
      const { userId, cookie } = await registerAndLogin(app, 'alice@example.com');
      const res = await app.inject({
        method: 'PUT',
        url: '/settings/notifications',
        cookies: { [SESSION_COOKIE]: cookie },
        payload: { notifyOnNewIssues: true },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ notifyOnNewIssues: true });

      const stored = await prisma.userNotificationPreference.findUnique({ where: { userId } });
      expect(stored?.notifyOnNewIssues).toBe(true);
    });
  });

  describe('POST /push/web/subscribe', () => {
    const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/shared-endpoint-abc';

    // Keying the upsert on the endpoint alone let anyone holding someone else's
    // endpoint reassign the row to their own account, silently cutting the
    // victim's new-edition pushes.
    it('does not transfer another account subscription', async () => {
      const victim = await registerAndLogin(app, 'push-victim@example.com');
      const attacker = await registerAndLogin(app, 'push-attacker@example.com');

      const subscribe = (cookie: string) =>
        app.inject({
          method: 'POST',
          url: '/push/web/subscribe',
          cookies: { flimsi_session: cookie },
          payload: { endpoint: ENDPOINT, keys: { p256dh: 'p256dh-value', auth: 'auth-value' } },
        });

      expect((await subscribe(victim.cookie)).statusCode).toBeLessThan(400);
      // Succeeds from the attacker's point of view — deliberately
      // indistinguishable, so it leaks nothing about who owns the endpoint.
      expect((await subscribe(attacker.cookie)).statusCode).toBeLessThan(400);

      const row = await prisma.webPushSubscription.findUniqueOrThrow({
        where: { endpoint: ENDPOINT },
        select: { userId: true },
      });
      expect(row.userId).toBe(victim.userId);
    });
  });

  describe('POST /push/register', () => {
    it('persists the token bound to the user', async () => {
      const { userId, cookie } = await registerAndLogin(app, 'alice@example.com');
      const token = 'ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]';
      const res = await app.inject({
        method: 'POST',
        url: '/push/register',
        cookies: { [SESSION_COOKIE]: cookie },
        payload: { token, platform: 'ios' },
      });
      expect(res.statusCode).toBe(204);
      const stored = await prisma.pushToken.findUnique({ where: { token } });
      expect(stored?.userId).toBe(userId);
      expect(stored?.platform).toBe('IOS');
    });

    it('upserts existing token to the current user', async () => {
      const alice = await registerAndLogin(app, 'alice@example.com');
      const bob = await registerAndLogin(app, 'bob@example.com');
      const token = 'ExponentPushToken[shared]';

      await app.inject({
        method: 'POST',
        url: '/push/register',
        cookies: { [SESSION_COOKIE]: alice.cookie },
        payload: { token, platform: 'android' },
      });
      const res = await app.inject({
        method: 'POST',
        url: '/push/register',
        cookies: { [SESSION_COOKIE]: bob.cookie },
        payload: { token, platform: 'ios' },
      });
      expect(res.statusCode).toBe(204);

      const stored = await prisma.pushToken.findUnique({ where: { token } });
      expect(stored?.userId).toBe(bob.userId);
      expect(stored?.platform).toBe('IOS');
    });

    it('rejects invalid platform with 400', async () => {
      const { cookie } = await registerAndLogin(app, 'alice@example.com');
      const res = await app.inject({
        method: 'POST',
        url: '/push/register',
        cookies: { [SESSION_COOKIE]: cookie },
        payload: { token: 'x'.repeat(40), platform: 'web' },
      });
      expect(res.statusCode).toBe(400);
    });
  });

  describe('POST /push/unregister', () => {
    it('removes only the calling user’s row for that token', async () => {
      const { userId, cookie } = await registerAndLogin(app, 'alice@example.com');
      const token = 'ExponentPushToken[delete-me]';

      await app.inject({
        method: 'POST',
        url: '/push/register',
        cookies: { [SESSION_COOKIE]: cookie },
        payload: { token, platform: 'ios' },
      });
      const res = await app.inject({
        method: 'POST',
        url: '/push/unregister',
        cookies: { [SESSION_COOKIE]: cookie },
        payload: { token },
      });
      expect(res.statusCode).toBe(204);
      const stored = await prisma.pushToken.findUnique({ where: { token } });
      expect(stored).toBeNull();
      // user still exists
      const stillThere = await prisma.user.findUnique({ where: { id: userId } });
      expect(stillThere).not.toBeNull();
    });
  });
});
