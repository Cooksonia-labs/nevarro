import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createFakeSigner, createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';

const SESSION_COOKIE = 'flimsi_session';

describe('POST /extension/verdict', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({ prisma, signer: createFakeSigner() });
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });
  beforeEach(async () => {
    await prisma.subscription.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.user.deleteMany();
  });

  async function authCookie(email = 'v@example.com'): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email, password: 'strong-pw-1234' },
    });
    const value = res.cookies.find((c) => c.name === SESSION_COOKIE)?.value;
    if (!value) throw new Error(`no session cookie (${res.statusCode})`);
    return `${SESSION_COOKIE}=${value}`;
  }

  it('401s without auth', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/extension/verdict',
      payload: { kind: 'site', domain: 'x.com' },
    });
    expect(res.statusCode).toBe(401);
  });

  it('returns a verdict for an authed user', async () => {
    const cookie = await authCookie();
    const res = await app.inject({
      method: 'POST',
      url: '/extension/verdict',
      headers: { cookie },
      payload: { kind: 'site', domain: 'unknown.example' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().kind).toBe('none');
  });

  it('400s on a bad payload', async () => {
    const cookie = await authCookie('v2@example.com');
    const res = await app.inject({
      method: 'POST',
      url: '/extension/verdict',
      headers: { cookie },
      payload: { kind: 'bogus' },
    });
    expect(res.statusCode).toBe(400);
  });
});
