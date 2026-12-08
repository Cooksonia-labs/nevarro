import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createCapturingEmailTransport, createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';

/**
 * The unauthenticated auth surface had no rate limiting at all.
 *
 * `/auth/login` was unlimited password guessing — and because verification is
 * argon2id at 19 MiB per attempt, it doubled as a cheap memory/CPU exhaustion
 * vector. `/auth/forgot-password` was an unmetered mail bomb at any address,
 * billed to us.
 *
 * Limits are set absurdly low here; the shipped defaults live in `config.ts`.
 */
describe('auth rate limits', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({
      prisma,
      // Reset mail needs a delivering transport, or the route 503s by design.
      emailTransport: createCapturingEmailTransport(),
      config: {
        AUTH_LOGIN_PER_MINUTE: 3,
        AUTH_REGISTER_PER_HOUR: 2,
        AUTH_FORGOT_PASSWORD_PER_HOUR: 2,
        AUTH_RESET_PASSWORD_PER_HOUR: 2,
        AUTH_WAITLIST_PER_HOUR: 2,
      },
    });
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  async function post(url: string, payload: Record<string, unknown>) {
    return app.inject({ method: 'POST', url, payload });
  }

  it('stops a login brute-force with 429', async () => {
    const attempt = () =>
      post('/auth/login', { email: 'nobody@example.com', password: 'wrong-pw' });
    // Three allowed (all 401 — the account doesn't exist), then the wall.
    for (let i = 0; i < 3; i += 1) {
      expect((await attempt()).statusCode).toBe(401);
    }
    const blocked = await attempt();
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toEqual({ error: 'too_many_attempts' });
  });

  it('caps registrations, each of which sends an email', async () => {
    expect(
      (await post('/auth/register', { email: 'rl1@example.com', password: 'strongpass1234' }))
        .statusCode,
    ).toBe(201);
    expect(
      (await post('/auth/register', { email: 'rl2@example.com', password: 'strongpass1234' }))
        .statusCode,
    ).toBe(201);
    const blocked = await post('/auth/register', {
      email: 'rl3@example.com',
      password: 'strongpass1234',
    });
    expect(blocked.statusCode).toBe(429);
  });

  // 429 rather than the uniform 202: a rate limit reveals nothing about
  // whether the address has an account, so enumeration stays impossible.
  it('caps password-reset mail without leaking whether the account exists', async () => {
    expect((await post('/auth/forgot-password', { email: 'a@example.com' })).statusCode).toBe(202);
    expect((await post('/auth/forgot-password', { email: 'b@example.com' })).statusCode).toBe(202);
    const blocked = await post('/auth/forgot-password', { email: 'c@example.com' });
    expect(blocked.statusCode).toBe(429);
    expect(JSON.stringify(blocked.json())).not.toMatch(/account|exists|unknown/i);
  });

  // The route that *issues* a reset token was metered; the one that *spends* it
  // was not, so candidate tokens could be sprayed at it indefinitely. A reset
  // token is a bearer secret — guessing is the attack, and attempts are the
  // thing worth bounding.
  it('caps reset-token guessing', async () => {
    const guess = () =>
      post('/auth/reset-password', { token: 'not-a-real-token', password: 'strongpass1234' });
    for (let i = 0; i < 2; i += 1) {
      expect((await guess()).statusCode).toBe(400);
    }
    const blocked = await guess();
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toEqual({ error: 'too_many_attempts' });
  });

  it('caps waitlist signups', async () => {
    await post('/auth/waitlist', { email: 'w1@example.com' });
    await post('/auth/waitlist', { email: 'w2@example.com' });
    expect((await post('/auth/waitlist', { email: 'w3@example.com' })).statusCode).toBe(429);
  });
});

/**
 * The password-reset honesty guarantee.
 *
 * With no POSTMARK_SERVER_TOKEN the transport is the logging stub: it resolves
 * having sent nothing, and `requestPasswordReset` additionally swallows send
 * errors to keep the response uniform. The result was a 202 telling a locked-out
 * user "a reset link is on its way" when no mail existed and they had nothing to
 * report. GO-LIVE.md listed outbound email as optional; for this path it is not.
 */
describe('password reset refuses to lie', () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = await setupTestDb();
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  it('503s instead of claiming a link was sent when no transport delivers', async () => {
    // No emailTransport injected → the logging stub, delivers: false.
    const app = await createTestServer({ prisma });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/forgot-password',
        payload: { email: 'someone@example.com' },
      });
      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({ error: 'email_not_configured' });
      expect(res.body).not.toMatch(/on its way/i);
    } finally {
      await app.close();
    }
  });

  it('202s and actually sends once a transport is configured', async () => {
    const transport = createCapturingEmailTransport();
    const app = await createTestServer({ prisma, emailTransport: transport });
    try {
      await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { email: 'reset-real@example.com', password: 'strongpass1234' },
      });
      transport.sent.length = 0;

      const res = await app.inject({
        method: 'POST',
        url: '/auth/forgot-password',
        payload: { email: 'reset-real@example.com' },
      });
      expect(res.statusCode).toBe(202);
      expect(transport.sent).toHaveLength(1);
      expect(transport.sent[0]!.to).toBe('reset-real@example.com');
    } finally {
      await app.close();
    }
  });
});
