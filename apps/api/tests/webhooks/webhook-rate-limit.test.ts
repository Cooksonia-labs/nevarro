import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createTestServer, testConfig } from '../helpers/test-server.js';
import { setupTestDb, teardownTestDb } from '../helpers/test-db.js';

/**
 * `plugins/rate-limit.ts` exempts both Postmark webhooks from the global
 * ceiling, on the stated grounds that they carry their own limiter. Only
 * `/api/email/inbound` actually constructed one, so `/webhooks/postmark/inbound`
 * — the URL Postmark is configured against in production — had no ceiling at
 * all, and parsed a full JSON body before the token check on every request.
 *
 * The limit is overridden to something small here rather than driven to the
 * 600 default. That is not only for speed: `testConfig` omitted
 * INBOUND_RATE_PER_MINUTE entirely (it is not typechecked, so nothing caught
 * it), which made `limit` undefined and `count >= undefined` always false — an
 * inert limiter that any test would have passed against. Setting it explicitly
 * is what makes these assertions mean anything.
 */
describe('Postmark webhook rate limits', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;

  const LIMIT = 3;

  const payload = {
    MessageID: 'rate-limit-1',
    From: 'sender@example.com',
    FromName: 'Sender',
    To: 'u-deadbeef@in.flimsi.app',
    OriginalRecipient: 'u-deadbeef@in.flimsi.app',
    Subject: 'Hello',
    TextBody: 'plain',
    HtmlBody: '<p>html</p>',
    Date: '2026-05-17T10:00:00.000Z',
  };

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({ prisma, config: { INBOUND_RATE_PER_MINUTE: LIMIT } });
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  beforeEach(async () => {
    await prisma.rawInboundEmail.deleteMany();
  });

  // The limiter is constructed once per plugin registration and keys on the
  // client IP, so each test needs its own address or the second inherits the
  // window the first already spent.
  function post(body: unknown, secret: string, remoteAddress: string) {
    return app.inject({
      method: 'POST',
      url: '/webhooks/postmark/inbound',
      headers: { 'x-postmark-webhook-token': secret },
      remoteAddress,
      payload: body as Record<string, unknown>,
    });
  }

  it('429s the inbound webhook once the window is spent', async () => {
    const codes: number[] = [];
    for (let i = 0; i < LIMIT + 1; i++) {
      const res = await post(
        { ...payload, MessageID: `rate-limit-${i}` },
        testConfig.POSTMARK_INBOUND_SECRET,
        '10.0.0.1',
      );
      codes.push(res.statusCode);
    }

    expect(codes.slice(0, LIMIT).every((c) => c === 200)).toBe(true);
    expect(codes[LIMIT]).toBe(429);
  });

  // Ordering, not just presence: an unauthenticated flood must not consume the
  // window the real provider depends on.
  it('does not spend the window on requests that fail authentication', async () => {
    for (let i = 0; i < LIMIT * 5; i++) {
      const res = await post(payload, 'wrong-secret', '10.0.0.2');
      expect(res.statusCode).toBe(401);
    }

    const ok = await post(
      { ...payload, MessageID: 'rate-limit-after-forged' },
      testConfig.POSTMARK_INBOUND_SECRET,
      '10.0.0.2',
    );
    expect(ok.statusCode).toBe(200);
  });
});
