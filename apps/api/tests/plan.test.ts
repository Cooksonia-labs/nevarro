import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';

/**
 * The plan fields on the user response.
 *
 * Without these the client cannot know what tier anyone is on, which is why the
 * app shipped with no plan badge, no gate and no upgrade path despite billing
 * being fully built on the server.
 */
describe('plan on the user response', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;

  async function registerAndGetMe(email: string): Promise<{
    cookie: string;
    me: () => Promise<Record<string, unknown>>;
    raw: () => Promise<string>;
  }> {
    const signup = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email, password: 'strongpass1234' },
    });
    expect(signup.statusCode).toBe(201);
    const cookies = signup.headers['set-cookie'] as string | string[];
    const cookie = Array.isArray(cookies) ? cookies.join('; ') : cookies;

    const fetchMe = async () => app.inject({ method: 'GET', url: '/auth/me', headers: { cookie } });

    return {
      cookie,
      me: async () => (await fetchMe()).json() as Promise<Record<string, unknown>>,
      raw: async () => (await fetchMe()).body,
    };
  }

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({ prisma });
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  it('reports a fresh account as FREE with no credit', async () => {
    const { me } = await registerAndGetMe('plan-fresh@example.com');
    expect(await me()).toMatchObject({ plan: 'FREE', paidUntil: null });
  });

  it('reports an explicitly PAID account as PAID', async () => {
    const email = 'plan-subscriber@example.com';
    const { me } = await registerAndGetMe(email);
    await prisma.user.update({ where: { email }, data: { plan: 'PAID' } });

    expect(await me()).toMatchObject({ plan: 'PAID' });
  });

  // The guard reads the *effective* plan, so the response must too — otherwise a
  // credited user is shown "Free" and an upgrade prompt while the server waves
  // them through every gate.
  it('reports an open referral credit as PAID even though the column says FREE', async () => {
    const email = 'plan-credited@example.com';
    const { me } = await registerAndGetMe(email);
    const until = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    await prisma.user.update({ where: { email }, data: { paidUntil: until } });

    const body = await me();
    expect(body).toMatchObject({ plan: 'PAID', paidUntil: until.toISOString() });

    const stored = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(stored.plan).toBe('FREE');
  });

  it('reports an expired referral credit as FREE', async () => {
    const email = 'plan-expired@example.com';
    const { me } = await registerAndGetMe(email);
    await prisma.user.update({
      where: { email },
      data: { paidUntil: new Date(Date.now() - 1000) },
    });

    expect(await me()).toMatchObject({ plan: 'FREE' });
  });

  // Billing state is gone from the model entirely — no provider is wired up —
  // so the response must not carry any residue of it.
  it('ships no billing fields to the client', async () => {
    const { raw } = await registerAndGetMe('plan-no-billing@example.com');
    const body = await raw();
    for (const field of ['stripeCustomerId', 'stripeSubId', 'planStatus', 'hasBillingAccount']) {
      expect(body).not.toContain(field);
    }
  });
});
