import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';

describe('GET /health', () => {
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

  it('returns 200 with status, version, and uptime', async () => {
    const response = await app.inject({ method: 'GET', url: '/health' });

    expect(response.statusCode).toBe(200);

    const body = response.json() as Record<string, unknown>;
    expect(body.status).toBe('ok');
    expect(typeof body.version).toBe('string');
    expect(typeof body.uptime).toBe('number');
    expect(body.uptime).toBeGreaterThan(0);
  });

  it('does not require auth', async () => {
    const response = await app.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
  });
});

/**
 * `/ready` vs `/health`.
 *
 * `/health` was the only endpoint and returned 200 unconditionally, with no
 * check of anything — while both the Dockerfile HEALTHCHECK and Railway pointed
 * at it. An API with a dead Postgres reported healthy and stayed in rotation
 * serving 500s.
 *
 * Liveness stays cheap on purpose: restarting the container every time the
 * database blips turns a hiccup into a restart loop.
 *
 * Database setup belongs in `beforeAll`, not inside an `it`. `setupTestDb`
 * drops and recreates the database and shells out to `prisma migrate deploy`;
 * `vitest.config.ts` raises `hookTimeout` to 60s precisely because that is
 * "a few seconds normally, but well past the 10s default when the machine is
 * busy". A test body gets the default 5s `testTimeout` instead, which the same
 * comment already says is not enough — so calling it from inside a test opts
 * out of the budget the config exists to provide. It timed out at 5.9s in CI.
 */
describe('GET /ready', () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = await setupTestDb();
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  it('reports ok when the database answers', async () => {
    const app = await createTestServer({ prisma });
    try {
      const res = await app.inject({ method: 'GET', url: '/ready' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ status: 'ok', checks: { database: 'ok' } });
    } finally {
      await app.close();
    }
  });

  it('reports 503 when the database is unreachable', async () => {
    // A client whose query always fails stands in for a dead Postgres.
    const broken = {
      ...prisma,
      $queryRaw: () => Promise.reject(new Error('connection refused')),
    } as unknown as typeof prisma;
    const app = await createTestServer({ prisma: broken });
    try {
      const res = await app.inject({ method: 'GET', url: '/ready' });
      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({ status: 'degraded', checks: { database: 'fail' } });

      // Liveness must NOT follow readiness down.
      const live = await app.inject({ method: 'GET', url: '/health' });
      expect(live.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});
