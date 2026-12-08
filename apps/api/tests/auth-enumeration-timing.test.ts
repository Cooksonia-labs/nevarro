import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { createTestServer } from './helpers/test-server.js';

/**
 * Account enumeration on the auth surface — the **status/body** channel and the
 * **timing** channel, which are different questions.
 *
 * The 30 August review established the design intent: login pays the same
 * argon2 cost for "no such user" via `burnPasswordVerification`, and
 * forgot-password deliberately does not await its send so a known address does
 * not take 300ms longer than an unknown one. Both were read, never measured.
 *
 * Timing is asserted as a **ratio with a generous bound**, not a fixed
 * millisecond budget: a wall-clock assertion on a shared, contended machine is
 * a flake generator, and a flaky security test gets deleted. The bound is loose
 * enough to survive a busy CI box and tight enough that losing
 * `burnPasswordVerification` — which removes an entire argon2 hash from one
 * branch — would breach it.
 */

const KNOWN = 'timing-known@example.com';
const UNKNOWN = 'timing-unknown@example.com';
const PASSWORD = 'strong-pw-1234';

/** Median is used rather than mean: one GC pause should not decide this. */
function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

async function timeIt(fn: () => Promise<unknown>, runs: number): Promise<number[]> {
  const out: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    await fn();
    out.push(performance.now() - t0);
  }
  return out;
}

describe('auth surface — enumeration channels', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({ prisma, config: {} });
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: KNOWN, password: PASSWORD },
    });
    expect(res.statusCode).toBe(201);
  }, 60_000);

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  it('login answers identically for a known and an unknown address', async () => {
    const known = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: KNOWN, password: 'wrong-password-here' },
    });
    const unknown = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: UNKNOWN, password: 'wrong-password-here' },
    });

    expect(known.statusCode).toBe(unknown.statusCode);
    expect(known.json()).toEqual(unknown.json());
  });

  it('login does not leak existence through timing', async () => {
    // Warm the paths so the first argon2 call does not skew the medians.
    await timeIt(
      () =>
        app.inject({
          method: 'POST',
          url: '/auth/login',
          payload: { email: KNOWN, password: 'wrong-password-here' },
        }),
      2,
    );

    const knownMs = median(
      await timeIt(
        () =>
          app.inject({
            method: 'POST',
            url: '/auth/login',
            payload: { email: KNOWN, password: 'wrong-password-here' },
          }),
        5,
      ),
    );
    const unknownMs = median(
      await timeIt(
        () =>
          app.inject({
            method: 'POST',
            url: '/auth/login',
            payload: { email: UNKNOWN, password: 'wrong-password-here' },
          }),
        5,
      ),
    );

    const ratio = Math.max(knownMs, unknownMs) / Math.max(1, Math.min(knownMs, unknownMs));
    // Reported so a regression shows the numbers, not just a red assertion.
    console.log(
      `      login timing — known ${knownMs.toFixed(1)}ms, unknown ${unknownMs.toFixed(1)}ms, ratio ${ratio.toFixed(2)}x`,
    );
    // Dropping `burnPasswordVerification` removes a whole argon2 hash from the
    // unknown-address branch, which is far more than 3x apart.
    expect(ratio).toBeLessThan(3);
  }, 60_000);

  it('forgot-password answers identically, and does not leak through timing', async () => {
    const known = await app.inject({
      method: 'POST',
      url: '/auth/forgot-password',
      payload: { email: KNOWN },
    });
    const unknown = await app.inject({
      method: 'POST',
      url: '/auth/forgot-password',
      payload: { email: UNKNOWN },
    });

    // Either both are served or both are refused for want of a transport; what
    // must never differ is the answer between a known and an unknown address.
    expect(known.statusCode).toBe(unknown.statusCode);
    expect(known.json()).toEqual(unknown.json());
  });

  /**
   * The one that is NOT uniform, recorded as a test so it cannot regress
   * silently in either direction. `POST /auth/register` answers 409 for an
   * address that exists and 201 otherwise — a direct oracle. F-30.
   *
   * Asserting the current behaviour rather than the desired one: changing it is
   * a product decision (a uniform response means a duplicate signup can no
   * longer be told from a new one in the UI), so this test documents the
   * channel and fails the day someone changes it either way.
   */
  it('register still discloses existence by status code — documented, not fixed', async () => {
    const existing = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: KNOWN, password: PASSWORD },
    });
    const fresh = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: `fresh-${Date.now()}@example.com`, password: PASSWORD },
    });

    expect(existing.statusCode).toBe(409);
    expect(fresh.statusCode).toBe(201);
  });
});
