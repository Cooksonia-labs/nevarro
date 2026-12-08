import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { handleInboundDelivery } from '../../src/services/email/inbound-intake.js';
import type { NormalizedInbound } from '../../src/services/email/inbound-adapters.js';
import { setupTestDb, teardownTestDb } from '../helpers/test-db.js';
import { stubLogger } from '../helpers/test-server.js';

const silentLogger = stubLogger();

function delivery(
  overrides: Partial<NormalizedInbound> & { messageId?: string },
): NormalizedInbound {
  const { messageId = 'msg-1', ...rest } = overrides;
  return {
    provider: 'postmark',
    payload: { MessageID: messageId, From: 'news@example.com' },
    receivedAt: new Date(),
    envelopeRecipient: null,
    auth: { spf: 'pass', dkim: 'pass', dmarc: 'pass', dkimDomain: 'example.com' },
    ...rest,
  } as NormalizedInbound;
}

describe('inbound intake idempotency', () => {
  let db: PrismaClient;

  beforeAll(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  beforeEach(async () => {
    await db.rawInboundEmail.deleteMany();
  });

  // The key exists so a provider redelivery is dropped but a fan-out is not.
  it('drops a genuine redelivery to the same recipient', async () => {
    const one = delivery({ envelopeRecipient: 'u-aaa@in.nevarroapp.com' });

    const first = await handleInboundDelivery({ prisma: db, logger: silentLogger }, one);
    const second = await handleInboundDelivery({ prisma: db, logger: silentLogger }, one);

    expect(second.duplicate).toBe(true);
    expect(second.id).toBe(first.id);
    expect(await db.rawInboundEmail.count()).toBe(1);
  });

  it('keeps both copies when one message fans out to two recipients', async () => {
    await handleInboundDelivery(
      { prisma: db, logger: silentLogger },
      delivery({ envelopeRecipient: 'u-aaa@in.nevarroapp.com' }),
    );
    const other = await handleInboundDelivery(
      { prisma: db, logger: silentLogger },
      delivery({ envelopeRecipient: 'u-bbb@in.nevarroapp.com' }),
    );

    expect(other.duplicate).toBeFalsy();
    expect(await db.rawInboundEmail.count()).toBe(2);
  });

  // Regression. `OriginalRecipient` is not required by the inbound schema and
  // providers legitimately omit it (Mailgun with no `recipient`, SES with empty
  // `receipt.recipients`). Folding a missing recipient into '' collapsed every
  // such delivery onto one shared key, so the same edition fanned out to two
  // readers was stored once and the second was discarded as a "duplicate" —
  // reintroducing exactly the loss the recipient is in the key to prevent.
  it('does not treat two recipientless deliveries of one message as duplicates', async () => {
    const first = await handleInboundDelivery(
      { prisma: db, logger: silentLogger },
      delivery({ envelopeRecipient: null }),
    );
    const second = await handleInboundDelivery(
      { prisma: db, logger: silentLogger },
      delivery({ envelopeRecipient: null }),
    );

    expect(second.duplicate).toBeFalsy();
    expect(second.id).not.toBe(first.id);
    expect(await db.rawInboundEmail.count()).toBe(2);

    // Skipping the key is the point: storing an unkeyed row is the cheaper
    // failure than dropping a reader's edition.
    const rows = await db.rawInboundEmail.findMany({ select: { messageKey: true } });
    expect(rows.every((r) => r.messageKey === null)).toBe(true);
  });
});
