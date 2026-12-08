import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
// The server-side constant. `@nevarro/api-client` exports a mirror of it for the
// clients, but apps/api does not depend on that package — the two are hand-synced.
import { ONBOARDING_COMPLETE_STEP } from '../../src/services/onboarding-service.js';
import { createFakeSigner, createTestServer } from '../helpers/test-server.js';
import { setupTestDb, teardownTestDb } from '../helpers/test-db.js';

const SESSION_COOKIE = 'flimsi_session';

/**
 * Crossing `ONBOARDING_COMPLETE_STEP` is the **only** path that seeds a user's
 * welcome issue — `setOnboardingStep` is where `ensureWelcomeIssue` is called
 * from, and nothing else calls it.
 *
 * That made it a silent dependency: any client that registers a user without
 * ever bumping the step leaves them on a permanently empty inbox. The Expo app
 * did exactly that (`signup()` then `router.replace('/(app)')`), so every
 * mobile-only signup got no welcome issue at all — a bug with no test to catch
 * it, because there were no onboarding-service tests.
 *
 * These pin both halves. The first is the bug as it was; the second is the
 * contract mobile now honours.
 */
describe('onboarding seeds the welcome issue', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = await setupTestDb();
    // A signer is required: the welcome body is uploaded before the issue row
    // is created, and without one `ensureWelcomeIssue` throws (and is swallowed).
    app = await createTestServer({ prisma, signer: createFakeSigner() });
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  async function register(email: string): Promise<{ userId: string; cookie: string }> {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email, password: 'strongpass1234' },
    });
    expect(res.statusCode).toBe(201);
    const setCookie = res.headers['set-cookie'];
    const raw = Array.isArray(setCookie) ? setCookie.join(';') : String(setCookie ?? '');
    const cookie = raw.match(new RegExp(`${SESSION_COOKIE}=([^;]+)`))?.[1] ?? '';
    const user = await prisma.user.findUniqueOrThrow({
      where: { email },
      select: { id: true },
    });
    return { userId: user.id, cookie };
  }

  const welcomeIssueCount = (userId: string) =>
    prisma.newsletterIssue.count({
      where: { sender: { fromEmail: `team+${userId}@welcome.flimsi.local` } },
    });

  it('leaves a fresh signup with no welcome issue until the step is crossed', async () => {
    const { userId } = await register('no-onboarding@example.com');

    const user = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { onboardingStep: true },
    });
    expect(user.onboardingStep).toBe(0);
    // This is the state a mobile signup used to be left in, permanently.
    expect(await welcomeIssueCount(userId)).toBe(0);
  });

  it('seeds exactly one welcome issue when a client completes onboarding', async () => {
    const { userId, cookie } = await register('completes-onboarding@example.com');
    expect(await welcomeIssueCount(userId)).toBe(0);

    const res = await app.inject({
      method: 'PATCH',
      url: '/auth/onboarding',
      cookies: { [SESSION_COOKIE]: cookie },
      payload: { step: ONBOARDING_COMPLETE_STEP },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ onboardingStep: ONBOARDING_COMPLETE_STEP });
    expect(await welcomeIssueCount(userId)).toBe(1);
  });

  it('is idempotent — completing twice does not seed a second issue', async () => {
    const { userId, cookie } = await register('twice-onboarding@example.com');
    for (let i = 0; i < 2; i += 1) {
      await app.inject({
        method: 'PATCH',
        url: '/auth/onboarding',
        cookies: { [SESSION_COOKIE]: cookie },
        payload: { step: ONBOARDING_COMPLETE_STEP },
      });
    }
    expect(await welcomeIssueCount(userId)).toBe(1);
  });

  it('does not seed on an intermediate step', async () => {
    const { userId, cookie } = await register('partial-onboarding@example.com');
    const res = await app.inject({
      method: 'PATCH',
      url: '/auth/onboarding',
      cookies: { [SESSION_COOKIE]: cookie },
      payload: { step: ONBOARDING_COMPLETE_STEP - 1 },
    });
    expect(res.statusCode).toBe(200);
    expect(await welcomeIssueCount(userId)).toBe(0);
  });
});
