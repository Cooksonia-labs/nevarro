import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createTestServer, testConfig } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { signUnsubscribeToken } from '../src/services/unsubscribe-token.js';

const SECRET = testConfig.EMAIL_UNSUBSCRIBE_SECRET ?? '';

describe('unsubscribe', () => {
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

  beforeEach(async () => {
    await prisma.emailSuppression.deleteMany();
  });

  it('suppresses the address via one-click POST', async () => {
    const token = signUnsubscribeToken(SECRET, { email: 'user@example.com' });
    const res = await app.inject({
      method: 'POST',
      url: `/unsubscribe?token=${encodeURIComponent(token)}`,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'unsubscribed' });
    expect(
      await prisma.emailSuppression.findUnique({ where: { email: 'user@example.com' } }),
    ).not.toBeNull();
  });

  // The shape a real mail client sends. Every other test here posts with no body
  // and no content-type, which Fastify accepts — so the suite was green while
  // production returned 415 to Gmail, Apple Mail and every other RFC 8058 client.
  it('accepts the real RFC 8058 one-click POST (urlencoded body)', async () => {
    const token = signUnsubscribeToken(SECRET, { email: 'oneclick@example.com' });
    const res = await app.inject({
      method: 'POST',
      url: `/unsubscribe?token=${encodeURIComponent(token)}`,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'List-Unsubscribe=One-Click',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'unsubscribed' });
    expect(
      await prisma.emailSuppression.findUnique({ where: { email: 'oneclick@example.com' } }),
    ).not.toBeNull();
  });

  // A body we can't parse must not cost the user their unsubscribe — the token
  // in the query string is the authorization, the body is a formality.
  it('still unsubscribes when the urlencoded body is junk', async () => {
    const token = signUnsubscribeToken(SECRET, { email: 'junk@example.com' });
    const res = await app.inject({
      method: 'POST',
      url: `/unsubscribe?token=${encodeURIComponent(token)}`,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: '%%%not=valid%%%&&&',
    });
    expect(res.statusCode).toBe(200);
  });

  it('renders a confirmation page via GET', async () => {
    const token = signUnsubscribeToken(SECRET, { email: 'g@example.com' });
    const res = await app.inject({
      method: 'GET',
      url: `/unsubscribe?token=${encodeURIComponent(token)}`,
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body.toLowerCase()).toContain('unsubscribed');
  });

  it('rejects an invalid token (400)', async () => {
    const res = await app.inject({ method: 'POST', url: '/unsubscribe?token=not-a-real-token' });
    expect(res.statusCode).toBe(400);
  });

  it('returns 503 when the unsubscribe secret is unset', async () => {
    const unconfigured = await createTestServer({
      prisma,
      config: { EMAIL_UNSUBSCRIBE_SECRET: undefined },
    });
    const token = signUnsubscribeToken(SECRET, { email: 'x@example.com' });
    const res = await unconfigured.inject({
      method: 'POST',
      url: `/unsubscribe?token=${encodeURIComponent(token)}`,
    });
    expect(res.statusCode).toBe(503);
    await unconfigured.close();
  });
});
