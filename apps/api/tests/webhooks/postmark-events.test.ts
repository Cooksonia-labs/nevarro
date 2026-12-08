import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createTestServer, testConfig } from '../helpers/test-server.js';
import { setupTestDb, teardownTestDb } from '../helpers/test-db.js';

const TOKEN_HEADER = { 'x-postmark-webhook-token': testConfig.POSTMARK_WEBHOOK_SECRET ?? '' };

describe('POST /webhooks/postmark/events', () => {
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
    await prisma.emailEvent.deleteMany();
    await prisma.emailSuppression.deleteMany();
  });

  it('records a delivery event with a valid token', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/webhooks/postmark/events',
      headers: TOKEN_HEADER,
      payload: {
        RecordType: 'Delivery',
        Recipient: 'user@example.com',
        MessageID: 'm1',
        DeliveredAt: '2026-06-05T10:00:00.000Z',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'accepted' });

    const rows = await prisma.emailEvent.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.type).toBe('DELIVERY');
    expect(rows[0]?.recipient).toBe('user@example.com');
    expect(rows[0]?.messageId).toBe('m1');
  });

  it('suppresses the recipient on a hard bounce (normalized address)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/webhooks/postmark/events',
      headers: TOKEN_HEADER,
      payload: {
        RecordType: 'Bounce',
        Email: 'Bouncy@Example.com',
        Type: 'HardBounce',
        TypeCode: 1,
        Description: 'The address is invalid',
      },
    });
    expect(res.statusCode).toBe(200);

    const supp = await prisma.emailSuppression.findUnique({
      where: { email: 'bouncy@example.com' },
    });
    expect(supp?.reason).toBe('HARD_BOUNCE');
  });

  it('returns 503 when the outbound webhook secret is unset', async () => {
    const unconfigured = await createTestServer({
      prisma,
      config: { POSTMARK_WEBHOOK_SECRET: undefined },
    });
    const res = await unconfigured.inject({
      method: 'POST',
      url: '/webhooks/postmark/events',
      headers: TOKEN_HEADER,
      payload: { RecordType: 'Delivery', Recipient: 'a@b.com' },
    });
    expect(res.statusCode).toBe(503);
    await unconfigured.close();
  });

  it('rejects a wrong token (401) and stores nothing', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/webhooks/postmark/events',
      headers: { 'x-postmark-webhook-token': 'obviously-wrong' },
      payload: { RecordType: 'Delivery', Recipient: 'a@b.com' },
    });
    expect(res.statusCode).toBe(401);
    expect(await prisma.emailEvent.count()).toBe(0);
  });

  it('acks but stores nothing for an untracked record type', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/webhooks/postmark/events',
      headers: TOKEN_HEADER,
      payload: { RecordType: 'Bogus', Recipient: 'a@b.com' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ignored' });
    expect(await prisma.emailEvent.count()).toBe(0);
  });
});
