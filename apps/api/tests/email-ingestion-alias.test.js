import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { createFakeSigner } from './helpers/test-server.js';
import { processRawInboundEmail } from '../src/workers/email-ingestion-worker.js';

/**
 * Alias-first routing: mail delivered to a per-source ingest alias is attributed
 * to that exact subscription, rather than inferred from the sender.
 *
 * Drives the pure processor directly — no Redis — which is the house convention
 * for worker tests.
 */

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

function payloadTo(recipient, over = {}) {
  return {
    MessageID: `msg-${Math.random().toString(36).slice(2)}`,
    From: 'Stratechery <letters@stratechery.com>',
    FromName: 'Stratechery',
    To: recipient,
    OriginalRecipient: recipient,
    Subject: 'Capital intensity is back',
    TextBody: 'A long readable essay about capital and the shape of the industry.',
    HtmlBody: '<p>A long readable essay about capital and the shape of the industry.</p>',
    Date: '2026-08-01T10:00:00.000Z',
    Headers: [
      { Name: 'List-Unsubscribe', Value: '<https://stratechery.com/unsub>' },
      { Name: 'List-Id', Value: 'stratechery.stratechery.com' },
    ],
    ...over,
  };
}

describe('inbound routing by ingest alias', () => {
  let prisma;
  let deps;

  beforeAll(async () => {
    prisma = await setupTestDb();
    deps = {
      prisma,
      signer: createFakeSigner(),
      logger,
      ingestMode: 'master',
    };
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  beforeEach(async () => {
    await prisma.rawInboundEmail.deleteMany();
    await prisma.userIssueEvent.deleteMany();
    await prisma.newsletterIssue.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.newsletterSource.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.user.deleteMany();
    logger.info.mockClear();
  });

  async function seedSubscriber({ alias, provisionState = 'VERIFICATION_REQUIRED' } = {}) {
    const user = await prisma.user.create({
      data: {
        email: `alias-${Math.random().toString(36).slice(2)}@example.com`,
      },
    });
    const sender = await prisma.newsletterSender.create({
      data: {
        fromEmail: `feed+stratechery@discovered.flimsi.local`,
        fromName: 'Stratechery',
        domain: 'stratechery.com',
      },
    });
    const source = await prisma.newsletterSource.create({
      data: { domain: 'stratechery.com', name: 'Stratechery', senderId: sender.id },
    });
    const subscription = await prisma.subscription.create({
      data: {
        userId: user.id,
        senderId: sender.id,
        sourceId: source.id,
        status: 'ACTIVE',
        provisionState,
        ingestAddress: alias,
      },
    });
    return { user, sender, source, subscription };
  }

  async function storeRaw(payload, over = {}) {
    return prisma.rawInboundEmail.create({
      data: { receivedAt: new Date(), rawPayload: payload, processedAt: null, ...over },
    });
  }

  it('routes to the aliased subscription and promotes it to ACTIVE', async () => {
    const alias = 'u-abc12345+stratechery@in.nevarroapp.com';
    const { subscription } = await seedSubscriber({ alias });
    const raw = await storeRaw(payloadTo(alias), { authVerdict: 'pass' });

    const result = await processRawInboundEmail(deps, raw.id);

    expect(result.outcome).toBe('stored');
    expect(result.mode).toBe('alias');
    expect(result.promoted).toBe(true);

    const after = await prisma.subscription.findUniqueOrThrow({
      where: { id: subscription.id },
      select: { provisionState: true, lastIssueAt: true },
    });
    // The first delivered edition is the only real proof a signup worked.
    expect(after.provisionState).toBe('ACTIVE');
    expect(after.lastIssueAt).not.toBeNull();

    const rawAfter = await prisma.rawInboundEmail.findUniqueOrThrow({ where: { id: raw.id } });
    expect(rawAfter.subscriptionId).toBe(subscription.id);
    expect(rawAfter.classification).toBe('newsletter');
  });

  it('matches on the envelope recipient even when the To: header was rewritten', async () => {
    const alias = 'u-abc12345+stratechery@in.nevarroapp.com';
    const { subscription } = await seedSubscriber({ alias });
    // ESPs rewrite To: routinely; the envelope is the fact.
    const raw = await storeRaw(
      payloadTo(alias, { To: 'subscribers@stratechery.com', OriginalRecipient: alias }),
      { authVerdict: 'pass' },
    );

    const result = await processRawInboundEmail(deps, raw.id);
    expect(result.mode).toBe('alias');
    const rawAfter = await prisma.rawInboundEmail.findUniqueOrThrow({ where: { id: raw.id } });
    expect(rawAfter.subscriptionId).toBe(subscription.id);
  });

  it('never promotes from mail that failed sender authentication', async () => {
    const alias = 'u-abc12345+stratechery@in.nevarroapp.com';
    const { subscription } = await seedSubscriber({ alias });
    const raw = await storeRaw(payloadTo(alias), { authVerdict: 'suspect' });

    const result = await processRawInboundEmail(deps, raw.id);

    expect(result.outcome).toBe('stored');
    expect(result.promoted).toBe(false);
    const after = await prisma.subscription.findUniqueOrThrow({
      where: { id: subscription.id },
      select: { provisionState: true },
    });
    // A forged message must not be able to mark a subscription healthy.
    expect(after.provisionState).toBe('VERIFICATION_REQUIRED');
  });

  it('notifies the aliased subscriber exactly once, and not on a redelivery', async () => {
    const alias = 'u-abc12345+stratechery@in.nevarroapp.com';
    const { user } = await seedSubscriber({ alias });
    const onIssueCreated = vi.fn();
    const onIssueStored = vi.fn();
    const payload = payloadTo(alias);

    const first = await storeRaw(payload, { authVerdict: 'pass' });
    await processRawInboundEmail({ ...deps, onIssueCreated, onIssueStored }, first.id);
    expect(onIssueCreated).toHaveBeenCalledTimes(1);
    expect(onIssueCreated).toHaveBeenCalledWith(user.id, expect.any(String));
    expect(onIssueStored).toHaveBeenCalledTimes(1);

    // Same message again (provider retry): deduped on content hash, so silent.
    const second = await storeRaw(payload, { authVerdict: 'pass' });
    const result = await processRawInboundEmail(
      { ...deps, onIssueCreated, onIssueStored },
      second.id,
    );
    expect(result.created).toBe(false);
    expect(onIssueCreated).toHaveBeenCalledTimes(1);
    expect(onIssueStored).toHaveBeenCalledTimes(1);
  });

  it('does not drag lastIssueAt backwards when an older edition is redelivered', async () => {
    const alias = 'u-abc12345+stratechery@in.nevarroapp.com';
    const { subscription } = await seedSubscriber({ alias });

    const recent = await storeRaw(
      payloadTo(alias, { Subject: 'Recent', Date: '2026-08-01T10:00:00.000Z' }),
      { authVerdict: 'pass' },
    );
    await processRawInboundEmail(deps, recent.id);
    const afterRecent = await prisma.subscription.findUniqueOrThrow({
      where: { id: subscription.id },
      select: { lastIssueAt: true },
    });

    const old = await storeRaw(
      payloadTo(alias, { Subject: 'Ancient', Date: '2026-01-01T10:00:00.000Z' }),
      { authVerdict: 'pass' },
    );
    await processRawInboundEmail(deps, old.id);
    const afterOld = await prisma.subscription.findUniqueOrThrow({
      where: { id: subscription.id },
      select: { lastIssueAt: true },
    });

    expect(afterOld.lastIssueAt?.getTime()).toBe(afterRecent.lastIssueAt?.getTime());
  });

  it('falls through to master fan-out when no alias matches', async () => {
    const alias = 'u-abc12345+stratechery@in.nevarroapp.com';
    const { user } = await seedSubscriber({ alias, provisionState: 'ACTIVE' });
    const onIssueCreated = vi.fn();

    // Master mode routes by sender, so the subscriber has to be attached to the
    // address the publisher actually mails from — not the synthetic discovery
    // sender the catalog subscribe created.
    const realSender = await prisma.newsletterSender.create({
      data: {
        fromEmail: 'letters@stratechery.com',
        fromName: 'Stratechery',
        domain: 'stratechery.com',
      },
    });
    await prisma.subscription.create({
      data: { userId: user.id, senderId: realSender.id, status: 'ACTIVE' },
    });

    // Delivered to the bare shared ingest address, not the alias.
    const raw = await storeRaw(payloadTo('ingest@in.nevarroapp.com'), { authVerdict: 'pass' });
    const result = await processRawInboundEmail({ ...deps, onIssueCreated }, raw.id);

    // Names the tier that handled it, rather than asserting the absence of a
    // label: master routing is the positive fact under test here, and "no mode
    // field" would also have been satisfied by a path that stopped existing.
    expect(result.mode).toBe('master');
    expect(result.outcome).toBe('stored');
    // Still reaches the subscriber, via the existing sender fan-out.
    expect(onIssueCreated).toHaveBeenCalledWith(user.id, expect.any(String));
    const rawAfter = await prisma.rawInboundEmail.findUniqueOrThrow({ where: { id: raw.id } });
    expect(rawAfter.subscriptionId).toBeNull();
  });

  it('fires onIssueStored once per edition, not once per subscriber', async () => {
    // Two subscribers to the same sender, neither aliased: master fan-out.
    const sender = await prisma.newsletterSender.create({
      data: {
        fromEmail: 'letters@stratechery.com',
        fromName: 'Stratechery',
        domain: 'stratechery.com',
      },
    });
    for (let i = 0; i < 2; i++) {
      const user = await prisma.user.create({
        data: {
          email: `fanout-${i}@example.com`,
        },
      });
      await prisma.subscription.create({
        data: { userId: user.id, senderId: sender.id, status: 'ACTIVE' },
      });
    }

    const onIssueCreated = vi.fn();
    const onIssueStored = vi.fn();
    const raw = await storeRaw(payloadTo('ingest@in.nevarroapp.com'), { authVerdict: 'pass' });
    await processRawInboundEmail({ ...deps, onIssueCreated, onIssueStored }, raw.id);

    // This is the whole reason the hook exists: per-edition work must not
    // multiply by audience size.
    expect(onIssueCreated).toHaveBeenCalledTimes(2);
    expect(onIssueStored).toHaveBeenCalledTimes(1);
  });
});
