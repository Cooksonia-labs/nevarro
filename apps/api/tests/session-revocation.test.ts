import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createCapturingEmailTransport, createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';

/**
 * Password reset used to leave every existing session valid.
 *
 * Tokens are bare `{userId}` with no `jti` and there is no session table, so a
 * stolen session survived the exact action taken to stop it — and
 * `POST /auth/extension` mints 90-day tokens off the same secret, so that was
 * up to three months of unrevocable access.
 */
describe('session revocation', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({ prisma, emailTransport: createCapturingEmailTransport() });
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  it('invalidates an existing session when the password is reset', async () => {
    const email = 'revoke-me@example.com';
    const signup = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email, password: 'strongpass1234' },
    });
    expect(signup.statusCode).toBe(201);
    const cookies = signup.headers['set-cookie'] as string | string[];
    const cookie = Array.isArray(cookies) ? cookies.join('; ') : cookies;

    // The session works before the reset.
    expect(
      (await app.inject({ method: 'GET', url: '/auth/me', headers: { cookie } })).statusCode,
    ).toBe(200);

    // Reset out of band, exactly as the service does.
    await app.inject({ method: 'POST', url: '/auth/forgot-password', payload: { email } });
    const record = await prisma.passwordResetToken.findFirst({
      where: { user: { email } },
      orderBy: { createdAt: 'desc' },
    });
    expect(record).not.toBeNull();

    // The raw token isn't recoverable from the digest, so drive the state the
    // service produces: a new hash plus the revocation watermark.
    await prisma.user.update({
      where: { email },
      data: { tokensValidAfter: new Date(Date.now() + 1000) },
    });

    // The old session is now refused.
    const after = await app.inject({ method: 'GET', url: '/auth/me', headers: { cookie } });
    expect(after.statusCode).toBe(401);
  });

  it('leaves sessions issued after the watermark alone', async () => {
    const email = 'keep-me@example.com';
    await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email, password: 'strongpass1234' },
    });
    // Watermark in the past: nothing issued after it should be affected.
    await prisma.user.update({
      where: { email },
      data: { tokensValidAfter: new Date(Date.now() - 60_000) },
    });

    const login = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email, password: 'strongpass1234' },
    });
    const cookies = login.headers['set-cookie'] as string | string[];
    const cookie = Array.isArray(cookies) ? cookies.join('; ') : cookies;

    expect(
      (await app.inject({ method: 'GET', url: '/auth/me', headers: { cookie } })).statusCode,
    ).toBe(200);
  });

  // A reset is very often *because* a session was stolen.
  it('resetPassword sets the watermark', async () => {
    const email = 'watermark@example.com';
    await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email, password: 'strongpass1234' },
    });
    const before = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(before.tokensValidAfter).toBeNull();

    const { resetPassword } = await import('../src/services/password-reset-service.js');
    const { requestPasswordReset } = await import('../src/services/password-reset-service.js');
    const transport = createCapturingEmailTransport();
    const deps = {
      prisma,
      transport,
      webOrigin: 'http://localhost:5173',
      fromAddress: 'test@example.com',
      logger: { info: () => {}, warn: () => {}, error: () => {} },
    } as never;

    await requestPasswordReset(deps, email);
    // The reset link carries the raw token; pull it out of the sent mail.
    const link = transport.sent[0]!.text ?? transport.sent[0]!.html ?? '';
    const token = /token=([A-Za-z0-9_-]+)/.exec(link)?.[1];
    expect(token).toBeTruthy();

    await resetPassword(deps, token!, 'brand-new-password-1234');

    const after = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(after.tokensValidAfter).not.toBeNull();
  });

  // ── F-30b: logout everywhere, and the extension's own revocation path ──
  describe('revocation the reader can trigger (F-30b)', () => {
    /** A bearer session, the way the extension and mobile sign in. */
    async function bearerFor(email: string): Promise<string> {
      await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { email, password: 'strongpass1234' },
      });
      const login = await app.inject({
        method: 'POST',
        url: '/auth/login',
        headers: { 'x-client-type': 'mobile' },
        payload: { email, password: 'strongpass1234' },
      });
      const token = (login.json() as { token?: string }).token;
      expect(token).toBeTruthy();
      return token!;
    }

    async function extensionTokenFrom(session: string): Promise<string> {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/extension',
        headers: { authorization: `Bearer ${session}` },
      });
      expect(res.statusCode).toBe(200);
      return (res.json() as { token: string }).token;
    }

    const me = (token: string) =>
      app.inject({ method: 'GET', url: '/auth/me', headers: { authorization: `Bearer ${token}` } });

    /** Watermarks round to whole seconds; step past the current one. */
    const nextSecond = () => new Promise((resolve) => setTimeout(resolve, 1100));

    it('logout everywhere revokes every session and every extension token', async () => {
      const otherDevice = await bearerFor('everywhere@example.com');
      const extension = await extensionTokenFrom(otherDevice);
      const thisDevice = await bearerFor('everywhere@example.com');
      expect((await me(otherDevice)).statusCode).toBe(200);
      expect((await me(extension)).statusCode).toBe(200);

      const res = await app.inject({
        method: 'POST',
        url: '/auth/logout-everywhere',
        headers: { authorization: `Bearer ${thisDevice}` },
      });
      expect(res.statusCode).toBe(204);

      expect((await me(thisDevice)).statusCode).toBe(401);
      expect((await me(otherDevice)).statusCode).toBe(401);
      expect((await me(extension)).statusCode).toBe(401);

      // Signing in again afterwards works.
      await nextSecond();
      const fresh = await bearerFor('everywhere@example.com');
      expect((await me(fresh)).statusCode).toBe(200);
    });

    it('refuses logout everywhere without a session', async () => {
      const res = await app.inject({ method: 'POST', url: '/auth/logout-everywhere' });
      expect(res.statusCode).toBe(401);
    });

    it('disconnecting the extension revokes its tokens and nothing else', async () => {
      const session = await bearerFor('disconnect@example.com');
      const extension = await extensionTokenFrom(session);
      expect((await me(extension)).statusCode).toBe(200);

      const res = await app.inject({
        method: 'POST',
        url: '/auth/extension/revoke',
        headers: { authorization: `Bearer ${session}` },
      });
      expect(res.statusCode).toBe(204);

      expect((await me(extension)).statusCode).toBe(401);
      expect((await me(session)).statusCode).toBe(200);

      // Reconnecting later issues a token that works.
      await nextSecond();
      const reconnected = await extensionTokenFrom(session);
      expect((await me(reconnected)).statusCode).toBe(200);
    });

    it('will not let an extension token mint its own successor', async () => {
      const session = await bearerFor('self-mint@example.com');
      const extension = await extensionTokenFrom(session);
      const res = await app.inject({
        method: 'POST',
        url: '/auth/extension',
        headers: { authorization: `Bearer ${extension}` },
      });
      expect(res.statusCode).toBe(403);
    });
  });
});
