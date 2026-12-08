import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createCapturingEmailTransport, createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';

const FLIMSI_ADDRESS_REGEX = /^u-[A-Za-z0-9_-]{8}@in\.nevarroapp\.com$/;
const SESSION_COOKIE = 'flimsi_session';

function cookieHeader(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers['set-cookie'];
  if (Array.isArray(raw)) return raw.join('; ');
  if (typeof raw === 'string') return raw;
  return '';
}

describe('auth routes', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = await setupTestDb();
    // A delivering transport: the logging stub reports `delivers: false`, and
    // /auth/forgot-password now refuses to run against it rather than claiming
    // to have sent mail it didn't.
    app = await createTestServer({ prisma, emailTransport: createCapturingEmailTransport() });
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  describe('POST /auth/register', () => {
    it('creates a user, sets a secure session cookie, and never exposes the password hash', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { email: 'alice@example.com', password: 'strong-pw-1234' },
      });

      expect(res.statusCode).toBe(201);

      const body = res.json() as { user: Record<string, unknown>; token?: string };
      expect(body.user.email).toBe('alice@example.com');
      // The delivery address is minted at registration but never sent to a
      // client — it's internal ingestion plumbing, not profile data.
      expect(body.user.inboundAddress).toBeUndefined();
      const stored = await prisma.accountAddress.findFirstOrThrow({
        where: { isPrimary: true, account: { user: { email: 'alice@example.com' } } },
        select: { address: true },
      });
      expect(stored.address).toMatch(FLIMSI_ADDRESS_REGEX);
      expect(body.user.onboardingStep).toBe(0);
      expect(body.user.timezone).toBe('UTC');
      expect(body.user.passwordHash).toBeUndefined();
      expect(body.user.isAdmin).toBe(false);
      expect(JSON.stringify(body)).not.toContain('argon2');
      // Web (no x-client-type header) gets the cookie and no token in body.
      expect(body.token).toBeUndefined();

      const cookies = cookieHeader(res);
      expect(cookies).toMatch(new RegExp(`${SESSION_COOKIE}=`));
      expect(cookies).toMatch(/HttpOnly/);
      expect(cookies).toMatch(/SameSite=Lax/i);
    });

    // Post-signup redirect contract: the web client routes a freshly-registered
    // user to /onboarding while onboardingStep is 0 (and to /inbox otherwise).
    // A brand-new account must therefore always come back at step 0.
    it('starts a new account at onboardingStep 0 (routes signup to /onboarding)', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { email: 'redirect@example.com', password: 'strong-pw-1234' },
      });
      expect(res.statusCode).toBe(201);
      expect((res.json() as { user: { onboardingStep: number } }).user.onboardingStep).toBe(0);
    });

    // The account and its first inbound address are minted in the same
    // statement as the user, so "a user with no account" should be unreachable
    // rather than a state every downstream read has to defend against.
    it('mints an account owning one primary inbound address', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { email: 'account@example.com', password: 'strong-pw-1234' },
      });
      expect(res.statusCode).toBe(201);

      const stored = await prisma.user.findUniqueOrThrow({
        where: { email: 'account@example.com' },
        select: {
          account: {
            select: { publicId: true, status: true, addresses: true },
          },
        },
      });

      expect(stored.account).not.toBeNull();
      expect(stored.account?.publicId).toMatch(/^acc_[0-9a-f]{32}$/);
      expect(stored.account?.status).toBe('ACTIVE');

      const addresses = stored.account?.addresses ?? [];
      expect(addresses).toHaveLength(1);
      expect(addresses[0]?.isPrimary).toBe(true);
      expect(addresses[0]?.retiredAt).toBeNull();
      expect(addresses[0]?.address).toMatch(FLIMSI_ADDRESS_REGEX);

      // Same rule as the address itself: none of this is profile data.
      expect(res.payload).not.toContain('acc_');
    });

    it('rejects a duplicate email with 409', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { email: 'alice@example.com', password: 'another-strong-pw' },
      });
      expect(res.statusCode).toBe(409);
    });

    it('rejects a weak password with 400', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { email: 'weak@example.com', password: 'short' },
      });
      expect(res.statusCode).toBe(400);
    });

    it('captures a valid browser timezone supplied at signup', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: {
          email: 'tz@example.com',
          password: 'strong-pw-1234',
          timezone: 'America/New_York',
        },
      });
      expect(res.statusCode).toBe(201);
      expect((res.json() as { user: Record<string, unknown> }).user.timezone).toBe(
        'America/New_York',
      );
    });

    it('ignores an unknown timezone and falls back to UTC', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: {
          email: 'tz-bad@example.com',
          password: 'strong-pw-1234',
          timezone: 'Mars/Phobos',
        },
      });
      expect(res.statusCode).toBe(201);
      expect((res.json() as { user: Record<string, unknown> }).user.timezone).toBe('UTC');
    });

    it('persists the marketing-site language supplied at signup', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: {
          email: 'fr@example.com',
          password: 'strong-pw-1234',
          locale: 'fr',
        },
      });
      expect(res.statusCode).toBe(201);
      expect((res.json() as { user: Record<string, unknown> }).user.locale).toBe('fr');
    });

    it('defaults the locale to en when absent or unsupported', async () => {
      const absent = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { email: 'loc-absent@example.com', password: 'strong-pw-1234' },
      });
      expect(absent.statusCode).toBe(201);
      expect((absent.json() as { user: Record<string, unknown> }).user.locale).toBe('en');

      // An unsupported value must never block signup — mirror the timezone rule.
      const junk = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { email: 'loc-junk@example.com', password: 'strong-pw-1234', locale: 'tlh' },
      });
      expect(junk.statusCode).toBe(201);
      expect((junk.json() as { user: Record<string, unknown> }).user.locale).toBe('en');
    });
  });

  describe('POST /auth/login', () => {
    it('logs in with the correct credentials', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email: 'alice@example.com', password: 'strong-pw-1234' },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json() as { user: Record<string, unknown> };
      expect(body.user.email).toBe('alice@example.com');
      expect(body.user.passwordHash).toBeUndefined();
      expect(cookieHeader(res)).toMatch(new RegExp(`${SESSION_COOKIE}=`));
    });

    it('rejects a wrong password with 401', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email: 'alice@example.com', password: 'wrong-password' },
      });
      expect(res.statusCode).toBe(401);
    });

    it('without rememberMe sets a session cookie (no Max-Age)', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email: 'alice@example.com', password: 'strong-pw-1234' },
      });
      expect(res.statusCode).toBe(200);
      const session = res.cookies.find((c) => c.name === SESSION_COOKIE);
      expect(session).toBeDefined();
      expect(session!.maxAge).toBeUndefined();
    });

    it('with rememberMe sets a long-lived persistent cookie', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email: 'alice@example.com', password: 'strong-pw-1234', rememberMe: true },
      });
      expect(res.statusCode).toBe(200);
      const session = res.cookies.find((c) => c.name === SESSION_COOKIE);
      expect(session).toBeDefined();
      // 30 days, in seconds.
      expect(session!.maxAge).toBe(30 * 24 * 60 * 60);
    });
  });

  describe('GET /auth/me', () => {
    it('returns 401 without a session cookie', async () => {
      const res = await app.inject({ method: 'GET', url: '/auth/me' });
      expect(res.statusCode).toBe(401);
    });

    it('returns the current user with a valid session cookie', async () => {
      const loginRes = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email: 'alice@example.com', password: 'strong-pw-1234' },
      });
      const session = loginRes.cookies.find((c) => c.name === SESSION_COOKIE);
      expect(session).toBeDefined();

      const meRes = await app.inject({
        method: 'GET',
        url: '/auth/me',
        cookies: { [SESSION_COOKIE]: session!.value },
      });

      expect(meRes.statusCode).toBe(200);
      const body = meRes.json() as Record<string, unknown>;
      expect(body.email).toBe('alice@example.com');
      expect(body.inboundAddress).toBeUndefined();
      expect(body.passwordHash).toBeUndefined();
    });
  });

  describe('PUT/DELETE /auth/avatar', () => {
    const TINY_PNG =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

    async function login(): Promise<string> {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email: 'alice@example.com', password: 'strong-pw-1234' },
      });
      return res.cookies.find((c) => c.name === SESSION_COOKIE)!.value;
    }

    it('rejects unauthenticated callers', async () => {
      const res = await app.inject({
        method: 'PUT',
        url: '/auth/avatar',
        payload: { dataUrl: TINY_PNG },
      });
      expect(res.statusCode).toBe(401);
    });

    it('stores a valid avatar and returns it from /auth/me', async () => {
      const session = await login();
      const putRes = await app.inject({
        method: 'PUT',
        url: '/auth/avatar',
        cookies: { [SESSION_COOKIE]: session },
        payload: { dataUrl: TINY_PNG },
      });
      expect(putRes.statusCode).toBe(200);
      expect((putRes.json() as Record<string, unknown>).avatarUrl).toBe(TINY_PNG);

      const meRes = await app.inject({
        method: 'GET',
        url: '/auth/me',
        cookies: { [SESSION_COOKIE]: session },
      });
      expect((meRes.json() as Record<string, unknown>).avatarUrl).toBe(TINY_PNG);
    });

    it('rejects non-image and malformed data URLs with 400', async () => {
      const session = await login();
      for (const dataUrl of [
        'data:text/html;base64,PGI+aGk8L2I+',
        'https://example.com/avatar.png',
        'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
      ]) {
        const res = await app.inject({
          method: 'PUT',
          url: '/auth/avatar',
          cookies: { [SESSION_COOKIE]: session },
          payload: { dataUrl },
        });
        expect(res.statusCode).toBe(400);
      }
    });

    it('rejects oversized payloads with 400', async () => {
      const session = await login();
      const res = await app.inject({
        method: 'PUT',
        url: '/auth/avatar',
        cookies: { [SESSION_COOKIE]: session },
        payload: { dataUrl: `data:image/png;base64,${'A'.repeat(210_000)}` },
      });
      expect(res.statusCode).toBe(400);
    });

    it('clears the avatar on DELETE', async () => {
      const session = await login();
      const res = await app.inject({
        method: 'DELETE',
        url: '/auth/avatar',
        cookies: { [SESSION_COOKIE]: session },
      });
      expect(res.statusCode).toBe(200);
      expect((res.json() as Record<string, unknown>).avatarUrl).toBeNull();
    });
  });

  describe('PUT /auth/interests', () => {
    async function login(): Promise<string> {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email: 'alice@example.com', password: 'strong-pw-1234' },
      });
      return res.cookies.find((c) => c.name === SESSION_COOKIE)!.value;
    }

    it('rejects unauthenticated callers', async () => {
      const res = await app.inject({
        method: 'PUT',
        url: '/auth/interests',
        payload: { interests: ['tech'] },
      });
      expect(res.statusCode).toBe(401);
    });

    it('normalises (lowercase + dedupe) and returns interests from /auth/me', async () => {
      const session = await login();
      const putRes = await app.inject({
        method: 'PUT',
        url: '/auth/interests',
        cookies: { [SESSION_COOKIE]: session },
        payload: { interests: ['Tech', 'tech', ' FINANCE '] },
      });
      expect(putRes.statusCode).toBe(200);
      const body = putRes.json() as { interests: string[] };
      expect([...body.interests].sort()).toEqual(['finance', 'tech']);

      const meRes = await app.inject({
        method: 'GET',
        url: '/auth/me',
        cookies: { [SESSION_COOKIE]: session },
      });
      expect((meRes.json() as { interests: string[] }).interests.sort()).toEqual([
        'finance',
        'tech',
      ]);
    });

    it('overwrites the prior selection (PUT is a full replace)', async () => {
      const session = await login();
      await app.inject({
        method: 'PUT',
        url: '/auth/interests',
        cookies: { [SESSION_COOKIE]: session },
        payload: { interests: ['tech', 'finance'] },
      });
      const res = await app.inject({
        method: 'PUT',
        url: '/auth/interests',
        cookies: { [SESSION_COOKIE]: session },
        payload: { interests: ['sports'] },
      });
      expect((res.json() as { interests: string[] }).interests).toEqual(['sports']);
    });

    it('accepts an empty list (skip)', async () => {
      const session = await login();
      const res = await app.inject({
        method: 'PUT',
        url: '/auth/interests',
        cookies: { [SESSION_COOKIE]: session },
        payload: { interests: [] },
      });
      expect(res.statusCode).toBe(200);
      expect((res.json() as { interests: string[] }).interests).toEqual([]);
    });
  });

  describe('PUT /auth/timezone', () => {
    async function login(): Promise<string> {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email: 'alice@example.com', password: 'strong-pw-1234' },
      });
      return res.cookies.find((c) => c.name === SESSION_COOKIE)!.value;
    }

    it('rejects unauthenticated callers', async () => {
      const res = await app.inject({
        method: 'PUT',
        url: '/auth/timezone',
        payload: { timezone: 'America/Chicago' },
      });
      expect(res.statusCode).toBe(401);
    });

    it('updates the stored timezone and reflects it in /auth/me', async () => {
      const session = await login();
      const putRes = await app.inject({
        method: 'PUT',
        url: '/auth/timezone',
        cookies: { [SESSION_COOKIE]: session },
        payload: { timezone: 'America/Chicago' },
      });
      expect(putRes.statusCode).toBe(200);
      expect((putRes.json() as Record<string, unknown>).timezone).toBe('America/Chicago');

      const meRes = await app.inject({
        method: 'GET',
        url: '/auth/me',
        cookies: { [SESSION_COOKIE]: session },
      });
      expect((meRes.json() as Record<string, unknown>).timezone).toBe('America/Chicago');
    });

    it('rejects an unknown timezone with 400', async () => {
      const session = await login();
      const res = await app.inject({
        method: 'PUT',
        url: '/auth/timezone',
        cookies: { [SESSION_COOKIE]: session },
        payload: { timezone: 'Not/AZone' },
      });
      expect(res.statusCode).toBe(400);
    });
  });

  describe('PUT /auth/username', () => {
    async function loginAs(email: string, password = 'strong-pw-1234'): Promise<string> {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email, password },
      });
      return res.cookies.find((c) => c.name === SESSION_COOKIE)!.value;
    }

    it('rejects unauthenticated callers', async () => {
      const res = await app.inject({
        method: 'PUT',
        url: '/auth/username',
        payload: { username: 'alice_h' },
      });
      expect(res.statusCode).toBe(401);
    });

    it('sets a username and returns it lowercased from /auth/me', async () => {
      const session = await loginAs('alice@example.com');
      const putRes = await app.inject({
        method: 'PUT',
        url: '/auth/username',
        cookies: { [SESSION_COOKIE]: session },
        payload: { username: 'Alice_H' },
      });
      expect(putRes.statusCode).toBe(200);
      expect((putRes.json() as Record<string, unknown>).username).toBe('alice_h');

      const meRes = await app.inject({
        method: 'GET',
        url: '/auth/me',
        cookies: { [SESSION_COOKIE]: session },
      });
      expect((meRes.json() as Record<string, unknown>).username).toBe('alice_h');
    });

    it('rejects an invalid format with 400', async () => {
      const session = await loginAs('alice@example.com');
      const res = await app.inject({
        method: 'PUT',
        url: '/auth/username',
        cookies: { [SESSION_COOKIE]: session },
        payload: { username: 'no spaces!' },
      });
      expect(res.statusCode).toBe(400);
    });

    it('rejects a reserved username with 400', async () => {
      const session = await loginAs('alice@example.com');
      const res = await app.inject({
        method: 'PUT',
        url: '/auth/username',
        cookies: { [SESSION_COOKIE]: session },
        payload: { username: 'admin' },
      });
      expect(res.statusCode).toBe(400);
    });

    it('rejects a taken username case-insensitively with 409', async () => {
      // alice owns 'alice_h' from the earlier test; a second user can't claim it.
      await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { email: 'bob@example.com', password: 'strong-pw-1234' },
      });
      const session = await loginAs('bob@example.com');
      const res = await app.inject({
        method: 'PUT',
        url: '/auth/username',
        cookies: { [SESSION_COOKIE]: session },
        payload: { username: 'ALICE_H' },
      });
      expect(res.statusCode).toBe(409);
    });

    it('lets a user change to a new available username', async () => {
      const session = await loginAs('alice@example.com');
      const res = await app.inject({
        method: 'PUT',
        url: '/auth/username',
        cookies: { [SESSION_COOKIE]: session },
        payload: { username: 'alice_2' },
      });
      expect(res.statusCode).toBe(200);
      expect((res.json() as Record<string, unknown>).username).toBe('alice_2');
    });
  });

  describe('POST /auth/logout', () => {
    it('clears the session cookie and returns 204', async () => {
      const res = await app.inject({ method: 'POST', url: '/auth/logout' });
      expect(res.statusCode).toBe(204);
      const cookies = cookieHeader(res);
      expect(cookies).toMatch(new RegExp(`${SESSION_COOKIE}=`));
      expect(cookies).toMatch(/Max-Age=0/);
    });
  });

  describe('POST /auth/waitlist', () => {
    it('adds a new email (no auth) and reports created: true', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/waitlist',
        payload: { email: 'waitlist@example.com', source: 'twitter' },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ created: true });

      const row = await prisma.waitlistEntry.findUnique({
        where: { email: 'waitlist@example.com' },
      });
      expect(row?.source).toBe('twitter');
    });

    it('persists UTM metadata when provided', async () => {
      const metadata = { utm_source: 'newsletter', utm_campaign: 'launch' };
      const res = await app.inject({
        method: 'POST',
        url: '/auth/waitlist',
        payload: { email: 'utm@example.com', source: 'newsletter', metadata },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ created: true });

      const row = await prisma.waitlistEntry.findUnique({
        where: { email: 'utm@example.com' },
      });
      expect(row?.metadata).toEqual(metadata);
    });

    it('is idempotent on a duplicate (case-insensitive) and reports created: false', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/waitlist',
        payload: { email: 'WaitList@Example.com' },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ created: false });

      // Still exactly one row — no duplicate, and the original source is kept.
      const count = await prisma.waitlistEntry.count({
        where: { email: 'waitlist@example.com' },
      });
      expect(count).toBe(1);
    });

    it('rejects an invalid email with 400', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/waitlist',
        payload: { email: 'not-an-email' },
      });
      expect(res.statusCode).toBe(400);
    });
  });

  describe('POST /auth/extension', () => {
    it('rejects unauthenticated callers', async () => {
      const res = await app.inject({ method: 'POST', url: '/auth/extension' });
      expect(res.statusCode).toBe(401);
    });

    it('issues a long-lived bearer token usable on protected routes', async () => {
      const loginRes = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email: 'alice@example.com', password: 'strong-pw-1234' },
      });
      const session = loginRes.cookies.find((c) => c.name === SESSION_COOKIE);
      expect(session).toBeDefined();

      const extRes = await app.inject({
        method: 'POST',
        url: '/auth/extension',
        cookies: { [SESSION_COOKIE]: session!.value },
      });
      expect(extRes.statusCode).toBe(200);
      const body = extRes.json() as { token: string; expiresAt: string; user: { email: string } };
      expect(typeof body.token).toBe('string');
      expect(body.token.length).toBeGreaterThan(20);
      expect(body.user.email).toBe('alice@example.com');
      expect(new Date(body.expiresAt).getTime()).toBeGreaterThan(
        Date.now() + 80 * 24 * 60 * 60 * 1000,
      );

      const meRes = await app.inject({
        method: 'GET',
        url: '/auth/me',
        headers: { authorization: `Bearer ${body.token}` },
      });
      expect(meRes.statusCode).toBe(200);
      const me = meRes.json() as { email: string };
      expect(me.email).toBe('alice@example.com');
    });
  });

  describe('password reset', () => {
    const ORIGINAL_PW = 'original-pw-1234';
    const NEW_PW = 'brand-new-pw-5678';

    function hashToken(raw: string): string {
      return createHash('sha256').update(raw).digest('hex');
    }

    /**
     * Registers a fresh user and inserts a reset token row directly, mirroring
     * exactly what the service stores (sha256 of the raw token). Redeeming with
     * `raw` therefore exercises the real `resetPassword` path end-to-end.
     */
    async function userWithToken(
      overrides: { expiresAt?: Date; usedAt?: Date } = {},
    ): Promise<{ email: string; userId: string; raw: string }> {
      const email = `reset-${randomUUID()}@example.com`;
      const reg = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { email, password: ORIGINAL_PW },
      });
      expect(reg.statusCode).toBe(201);
      const user = await prisma.user.findUnique({ where: { email } });
      const raw = randomUUID().replace(/-/g, '');
      await prisma.passwordResetToken.create({
        data: {
          userId: user!.id,
          tokenHash: hashToken(raw),
          expiresAt: overrides.expiresAt ?? new Date(Date.now() + 60 * 60 * 1000),
          usedAt: overrides.usedAt ?? null,
        },
      });
      return { email, userId: user!.id, raw };
    }

    it('POST /auth/forgot-password issues exactly one token for a known email (202)', async () => {
      const email = `forgot-${randomUUID()}@example.com`;
      await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { email, password: ORIGINAL_PW },
      });
      const userId = (await prisma.user.findUnique({ where: { email } }))!.id;

      const res = await app.inject({
        method: 'POST',
        url: '/auth/forgot-password',
        payload: { email },
      });
      expect(res.statusCode).toBe(202);
      expect(await prisma.passwordResetToken.count({ where: { userId } })).toBe(1);

      // Requesting again invalidates the first token — never more than one active.
      const res2 = await app.inject({
        method: 'POST',
        url: '/auth/forgot-password',
        payload: { email },
      });
      expect(res2.statusCode).toBe(202);
      expect(await prisma.passwordResetToken.count({ where: { userId } })).toBe(1);
    });

    it('POST /auth/forgot-password returns the same 202 for an unknown email and creates no token', async () => {
      const before = await prisma.passwordResetToken.count();
      const res = await app.inject({
        method: 'POST',
        url: '/auth/forgot-password',
        payload: { email: `ghost-${randomUUID()}@example.com` },
      });
      expect(res.statusCode).toBe(202);
      expect(await prisma.passwordResetToken.count()).toBe(before);
    });

    it('POST /auth/reset-password sets the new password, consumes the token, and rejects the old password', async () => {
      const { email, raw } = await userWithToken();

      const res = await app.inject({
        method: 'POST',
        url: '/auth/reset-password',
        payload: { token: raw, password: NEW_PW },
      });
      expect(res.statusCode).toBe(200);

      // Old password no longer works.
      const oldLogin = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email, password: ORIGINAL_PW },
      });
      expect(oldLogin.statusCode).toBe(401);

      // New password works.
      const newLogin = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email, password: NEW_PW },
      });
      expect(newLogin.statusCode).toBe(200);

      // Token is consumed (single-use).
      const token = await prisma.passwordResetToken.findUnique({
        where: { tokenHash: hashToken(raw) },
      });
      expect(token?.usedAt).not.toBeNull();
    });

    it('rejects an unknown token with 400', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/reset-password',
        payload: { token: 'this-token-does-not-exist', password: NEW_PW },
      });
      expect(res.statusCode).toBe(400);
    });

    it('rejects an expired token with 400', async () => {
      const { raw } = await userWithToken({ expiresAt: new Date(Date.now() - 1000) });
      const res = await app.inject({
        method: 'POST',
        url: '/auth/reset-password',
        payload: { token: raw, password: NEW_PW },
      });
      expect(res.statusCode).toBe(400);
    });

    it('rejects an already-used token with 400', async () => {
      const { raw } = await userWithToken({ usedAt: new Date() });
      const res = await app.inject({
        method: 'POST',
        url: '/auth/reset-password',
        payload: { token: raw, password: NEW_PW },
      });
      expect(res.statusCode).toBe(400);
    });

    it('rejects a too-weak new password with 400', async () => {
      const { raw } = await userWithToken();
      const res = await app.inject({
        method: 'POST',
        url: '/auth/reset-password',
        payload: { token: raw, password: 'short' },
      });
      expect(res.statusCode).toBe(400);
    });
  });
});
