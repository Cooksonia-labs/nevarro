import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createTestServer, testConfig } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { signSession } from '../src/utils/tokens.js';

const SESSION_COOKIE = 'flimsi_session';

function cookieHeader(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers['set-cookie'];
  if (Array.isArray(raw)) return raw.join('; ');
  if (typeof raw === 'string') return raw;
  return '';
}

async function registerUser(
  app: FastifyInstance,
  email: string,
  password: string,
): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: { email, password },
  });
  expect(res.statusCode).toBe(201);
  return cookieHeader(res);
}

describe('DELETE /auth/me (account deletion)', () => {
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

  it('rejects an unauthenticated request', async () => {
    const res = await app.inject({ method: 'DELETE', url: '/auth/me', payload: {} });
    expect(res.statusCode).toBe(401);
  });

  it('rejects a wrong password without deleting (password account)', async () => {
    const cookie = await registerUser(app, 'del-wrong@example.com', 'strong-pw-1234');
    const res = await app.inject({
      method: 'DELETE',
      url: '/auth/me',
      headers: { cookie },
      payload: { password: 'not-the-password' },
    });
    expect(res.statusCode).toBe(403);
    expect(
      await prisma.user.findUnique({ where: { email: 'del-wrong@example.com' } }),
    ).not.toBeNull();
  });

  it('deletes the account and cascades its data with the correct password', async () => {
    const cookie = await registerUser(app, 'del-ok@example.com', 'strong-pw-1234');
    const user = await prisma.user.findUniqueOrThrow({ where: { email: 'del-ok@example.com' } });

    // A user-owned row (Subscription) and a global row (NewsletterSender) — the
    // subscription must cascade away, the sender must survive.
    const sender = await prisma.newsletterSender.create({
      data: {
        fromEmail: `sender-${user.id}@example.com`,
        fromName: 'Sender',
        domain: 'example.com',
      },
    });
    const sub = await prisma.subscription.create({
      data: { userId: user.id, senderId: sender.id, tags: [] },
    });

    const res = await app.inject({
      method: 'DELETE',
      url: '/auth/me',
      headers: { cookie },
      payload: { password: 'strong-pw-1234' },
    });

    expect(res.statusCode).toBe(204);
    // The session cookie is cleared (re-set with an immediate expiry).
    expect(cookieHeader(res)).toMatch(new RegExp(`${SESSION_COOKIE}=`));
    expect(await prisma.user.findUnique({ where: { id: user.id } })).toBeNull();
    expect(await prisma.subscription.findUnique({ where: { id: sub.id } })).toBeNull();
    expect(await prisma.newsletterSender.findUnique({ where: { id: sender.id } })).not.toBeNull();
  });

  it('rejects a wrong email confirmation without deleting (OAuth-only account)', async () => {
    const oauthUser = await prisma.user.create({
      data: {
        email: 'oauth-wrong@example.com',
        googleId: 'g-oauth-wrong',
      },
    });
    const token = await signSession(oauthUser.id, testConfig.JWT_SECRET);
    const res = await app.inject({
      method: 'DELETE',
      url: '/auth/me',
      headers: { cookie: `${SESSION_COOKIE}=${token}` },
      payload: { confirmEmail: 'someone-else@example.com' },
    });
    expect(res.statusCode).toBe(403);
    expect(await prisma.user.findUnique({ where: { id: oauthUser.id } })).not.toBeNull();
  });

  it('deletes an OAuth-only account with a matching email confirmation', async () => {
    const oauthUser = await prisma.user.create({
      data: {
        email: 'oauth-ok@example.com',
        googleId: 'g-oauth-ok',
      },
    });
    const token = await signSession(oauthUser.id, testConfig.JWT_SECRET);
    const res = await app.inject({
      method: 'DELETE',
      url: '/auth/me',
      headers: { cookie: `${SESSION_COOKIE}=${token}` },
      payload: { confirmEmail: 'oauth-ok@example.com' },
    });
    expect(res.statusCode).toBe(204);
    expect(await prisma.user.findUnique({ where: { id: oauthUser.id } })).toBeNull();
  });
});
