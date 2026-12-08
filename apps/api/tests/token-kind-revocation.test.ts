import cookie from '@fastify/cookie';
import Fastify, { type FastifyInstance } from 'fastify';
import type { PrismaClient, User } from '@prisma/client';
import { decodeJwt, SignJWT } from 'jose';
import { afterEach, describe, expect, it } from 'vitest';
import { issuedBefore, registerAuthPlugin } from '../src/plugins/auth.js';
import { signSession, verifySession } from '../src/utils/tokens.js';

/**
 * F-30b: extension tokens are revocable on their own.
 *
 * The plugin is driven through a real Fastify instance with a stub user lookup,
 * so this needs no database and runs everywhere. The route-level behaviour
 * (the two revocation endpoints, the self-mint refusal) is covered against a
 * real database in `session-revocation.test.ts`.
 */

const SECRET = 'test-secret-that-is-long-enough-for-hs256-0123456789';

function userWith(over: Partial<User> = {}): User {
  return {
    id: 'user_1',
    email: 'reader@example.com',
    tokensValidAfter: null,
    extensionTokensValidAfter: null,
    ...over,
  } as User;
}

let app: FastifyInstance | undefined;

async function serverFor(user: User): Promise<FastifyInstance> {
  const prisma = {
    user: { findUnique: async () => user },
  } as unknown as PrismaClient;
  const instance = Fastify();
  await instance.register(cookie);
  await registerAuthPlugin(instance, { prisma, sessionKeys: SECRET, cookieName: 'session' });
  instance.get('/whoami', async (request) => {
    const current = request.requireUser();
    return { id: current.id, kind: request.authKind };
  });
  await instance.ready();
  app = instance;
  return instance;
}

async function call(server: FastifyInstance, token: string) {
  return server.inject({
    method: 'GET',
    url: '/whoami',
    headers: { authorization: `Bearer ${token}` },
  });
}

/** A watermark comfortably after any token minted so far in this test. */
const future = () => new Date(Date.now() + 5_000);
/** A watermark comfortably before any token minted in this test. */
const past = () => new Date(Date.now() - 60_000);

afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('token kind', () => {
  it('leaves an ordinary session payload exactly as it was', async () => {
    const token = await signSession('user_1', SECRET);
    expect(decodeJwt(token)).not.toHaveProperty('kind');
    expect((await verifySession(token, SECRET)).kind).toBe('session');
  });

  it('marks an extension token', async () => {
    const token = await signSession('user_1', SECRET, '90d', { kind: 'extension' });
    expect(decodeJwt(token).kind).toBe('extension');
    expect((await verifySession(token, SECRET)).kind).toBe('extension');
  });

  it('treats an unknown kind as a session, never as something more trusted', async () => {
    const token = await new SignJWT({ userId: 'user_1', kind: 'admin' })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode(SECRET));
    expect((await verifySession(token, SECRET)).kind).toBe('session');
  });
});

describe('issuedBefore', () => {
  it('rounds a token from the same second as the watermark to revoked', () => {
    const watermark = new Date('2026-12-08T10:00:00.400Z');
    const sameSecond = Math.floor(watermark.getTime() / 1000);
    expect(issuedBefore(sameSecond, watermark)).toBe(true);
    expect(issuedBefore(sameSecond + 1, watermark)).toBe(false);
  });

  it('never revokes against a missing watermark', () => {
    expect(issuedBefore(0, null)).toBe(false);
    expect(issuedBefore(0, undefined)).toBe(false);
  });
});

describe('the auth plugin', () => {
  it('rejects an extension token issued before the extension watermark', async () => {
    const token = await signSession('user_1', SECRET, '90d', { kind: 'extension' });
    const server = await serverFor(userWith({ extensionTokensValidAfter: future() }));
    expect((await call(server, token)).statusCode).toBe(401);
  });

  it('does not let the extension watermark touch an ordinary session', async () => {
    const token = await signSession('user_1', SECRET);
    const server = await serverFor(userWith({ extensionTokensValidAfter: future() }));
    const res = await call(server, token);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ id: 'user_1', kind: 'session' });
  });

  it('accepts an extension token issued after the extension watermark', async () => {
    const token = await signSession('user_1', SECRET, '90d', { kind: 'extension' });
    const server = await serverFor(userWith({ extensionTokensValidAfter: past() }));
    const res = await call(server, token);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ id: 'user_1', kind: 'extension' });
  });

  it('revokes extension tokens with the account-wide watermark too', async () => {
    const token = await signSession('user_1', SECRET, '90d', { kind: 'extension' });
    const server = await serverFor(userWith({ tokensValidAfter: future() }));
    expect((await call(server, token)).statusCode).toBe(401);
  });

  it('revokes sessions with the account-wide watermark', async () => {
    const token = await signSession('user_1', SECRET);
    const server = await serverFor(userWith({ tokensValidAfter: future() }));
    expect((await call(server, token)).statusCode).toBe(401);
  });
});
