import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';

const DAY_MS = 24 * 60 * 60 * 1000;

function cookieHeader(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers['set-cookie'];
  if (Array.isArray(raw)) return raw.join('; ');
  if (typeof raw === 'string') return raw;
  return '';
}

describe('referral program', () => {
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

  function register(email: string, extra: Record<string, unknown> = {}) {
    return app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email, password: 'strong-pw-1234', ...extra },
    });
  }

  it('exposes a referralCode on the signup response', async () => {
    const res = await register('ref-shape@example.com');
    expect(res.statusCode).toBe(201);
    const { user } = res.json() as { user: { referralCode: string } };
    expect(typeof user.referralCode).toBe('string');
    expect(user.referralCode.length).toBeGreaterThan(0);
  });

  it('links referredBy and credits both accounts 30 days on a valid ref', async () => {
    const referrerRes = await register('referrer@example.com');
    const referrer = (referrerRes.json() as { user: { id: string; referralCode: string } }).user;
    const referrerCookie = cookieHeader(referrerRes);

    const inviteeRes = await register('invitee@example.com', { ref: referrer.referralCode });
    expect(inviteeRes.statusCode).toBe(201);
    const invitee = (inviteeRes.json() as { user: { id: string } }).user;

    const [dbReferrer, dbInvitee] = await Promise.all([
      prisma.user.findUnique({ where: { id: referrer.id } }),
      prisma.user.findUnique({ where: { id: invitee.id } }),
    ]);

    expect(dbInvitee?.referredBy).toBe(referrer.id);

    for (const credited of [dbReferrer, dbInvitee]) {
      const paidUntil = credited?.paidUntil;
      expect(paidUntil).toBeTruthy();
      if (paidUntil) {
        const diff = paidUntil.getTime() - Date.now();
        expect(diff).toBeGreaterThan(29 * DAY_MS);
        expect(diff).toBeLessThan(31 * DAY_MS);
      }
    }

    const countRes = await app.inject({
      method: 'GET',
      url: '/auth/referrals',
      headers: { cookie: referrerCookie },
    });
    expect(countRes.statusCode).toBe(200);
    expect((countRes.json() as { count: number }).count).toBe(1);
  });

  it('ignores an unknown ref code — signup still succeeds with no credit', async () => {
    const res = await register('organic@example.com', { ref: 'does-not-exist' });
    expect(res.statusCode).toBe(201);
    const { user } = res.json() as { user: { id: string } };
    const dbUser = await prisma.user.findUnique({ where: { id: user.id } });
    expect(dbUser?.referredBy).toBeNull();
    expect(dbUser?.paidUntil).toBeNull();
  });
});
