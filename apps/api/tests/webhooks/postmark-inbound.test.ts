import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createTestServer, testConfig } from '../helpers/test-server.js';
import { setupTestDb, teardownTestDb } from '../helpers/test-db.js';

const FIXTURE_PAYLOAD = {
  MessageID: 'msg-abc-123',
  From: 'sender@example.com',
  FromName: 'Sender',
  To: 'u-deadbeef@in.flimsi.app',
  // Postmark always sends the SMTP envelope recipient on inbound. The
  // fixture omitted it, which made the redelivery test below pass only
  // because a missing recipient used to collapse into the empty string.
  OriginalRecipient: 'u-deadbeef@in.flimsi.app',
  Subject: 'Hello from Postmark',
  TextBody: 'plain body',
  HtmlBody: '<p>html body</p>',
  Date: '2026-05-17T10:00:00.000Z',
  Headers: [{ Name: 'X-Custom', Value: 'anything' }],
};

describe('POST /webhooks/postmark/inbound', () => {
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
    await prisma.rawInboundEmail.deleteMany();
  });

  it('accepts a valid payload with the correct secret and stores exactly one row', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/webhooks/postmark/inbound',
      headers: {
        'x-postmark-webhook-token': testConfig.POSTMARK_INBOUND_SECRET,
      },
      payload: FIXTURE_PAYLOAD,
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'accepted' });

    const rows = await prisma.rawInboundEmail.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.processedAt).toBeNull();
    expect(rows[0]?.rawPayload).toMatchObject({
      MessageID: 'msg-abc-123',
      Subject: 'Hello from Postmark',
      Headers: [{ Name: 'X-Custom', Value: 'anything' }],
    });
  });

  // Providers redeliver. Without a key on the delivery, a retry created a
  // second raw row, and the duplicate was only caught a layer later by the
  // issue content hash — which is derived from subject+sender+date, not from
  // the message identity.
  it('stores a redelivered message once and still answers 200', async () => {
    const send = () =>
      app.inject({
        method: 'POST',
        url: '/webhooks/postmark/inbound',
        headers: { 'x-postmark-webhook-token': testConfig.POSTMARK_INBOUND_SECRET },
        payload: FIXTURE_PAYLOAD,
      });

    const first = await send();
    const second = await send();

    // 200 both times on purpose: a non-2xx makes the provider retry forever.
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(await prisma.rawInboundEmail.count()).toBe(1);
  });

  // The same edition BCC'd to two readers arrives as two posts sharing one
  // Message-ID. Keying on provider+id alone would drop the second, and one
  // reader would never get their copy — hence the recipient in the key.
  it('keeps deliveries of one message to different recipients apart', async () => {
    for (const to of ['u-reader1@in.nevarroapp.com', 'u-reader2@in.nevarroapp.com']) {
      const res = await app.inject({
        method: 'POST',
        url: '/webhooks/postmark/inbound',
        headers: { 'x-postmark-webhook-token': testConfig.POSTMARK_INBOUND_SECRET },
        payload: { ...FIXTURE_PAYLOAD, To: to, OriginalRecipient: to },
      });
      expect(res.statusCode).toBe(200);
    }

    expect(await prisma.rawInboundEmail.count()).toBe(2);
  });

  // A delivery with no envelope recipient gets no idempotency key at all, so
  // both copies are stored.
  //
  // That is the deliberate trade. `OriginalRecipient` is not required by the
  // inbound schema and providers legitimately omit it (Mailgun with no
  // `recipient`, SES with empty `receipt.recipients`). Folding a missing
  // recipient into '' put every such delivery on one shared key, so the same
  // edition fanned out to two readers was stored once and the second was
  // dropped as a duplicate — the exact loss the recipient is in the key to
  // prevent. A duplicate raw row is cheap and self-correcting: the unique
  // `content_hash` on the issue collapses it a layer later. A reader's missing
  // edition is not recoverable.
  it('skips idempotency entirely when the provider sends no envelope recipient', async () => {
    const { OriginalRecipient: _omitted, ...noEnvelope } = FIXTURE_PAYLOAD;
    const send = () =>
      app.inject({
        method: 'POST',
        url: '/webhooks/postmark/inbound',
        headers: { 'x-postmark-webhook-token': testConfig.POSTMARK_INBOUND_SECRET },
        payload: noEnvelope,
      });

    expect((await send()).statusCode).toBe(200);
    expect((await send()).statusCode).toBe(200);

    expect(await prisma.rawInboundEmail.count()).toBe(2);
    const rows = await prisma.rawInboundEmail.findMany({ select: { messageKey: true } });
    expect(rows.every((r) => r.messageKey === null)).toBe(true);
  });

  it('rejects a request with no secret header (401) and creates no rows', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/webhooks/postmark/inbound',
      payload: FIXTURE_PAYLOAD,
    });
    expect(res.statusCode).toBe(401);
    expect(await prisma.rawInboundEmail.count()).toBe(0);
  });

  it('rejects a request with the wrong secret (401) and creates no rows', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/webhooks/postmark/inbound',
      headers: { 'x-postmark-webhook-token': 'obviously-wrong' },
      payload: FIXTURE_PAYLOAD,
    });
    expect(res.statusCode).toBe(401);
    expect(await prisma.rawInboundEmail.count()).toBe(0);
  });

  // The 400 is unchanged; what changed is that it no longer disappears. This
  // is the production URL Postmark posts to, and a schema-invalid payload here
  // used to leave nothing at all behind — no row, no log line — so a provider
  // sending a shape we had stopped accepting looked identical to no mail.
  it('rejects a malformed body (400) and records the reason', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/webhooks/postmark/inbound',
      headers: {
        'x-postmark-webhook-token': testConfig.POSTMARK_INBOUND_SECRET,
      },
      payload: { random: 'thing', without: 'required fields' },
    });
    expect(res.statusCode).toBe(400);

    const rows = await prisma.rawInboundEmail.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.classification).toBe('rejected');
    expect(rows[0]!.provider).toBe('postmark');
    expect(rows[0]!.detectionSignals).toContain('reason=payload_schema_invalid');
  });
});
