import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { processRawInboundEmail } from '../src/workers/email-ingestion-worker.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { createFakeSigner } from './helpers/test-server.js';
import { fixtureToPayload } from './helpers/eml-fixtures.js';

const FIXTURE_RECIPIENT = 'u-Ab3dEf9z@in.flimsi.app';
const silentLogger = { info: () => {}, warn: () => {}, error: () => {} };

/** @type {import('@prisma/client').PrismaClient} */
let prisma;

beforeAll(async () => {
  prisma = await setupTestDb();
});

afterAll(async () => {
  await teardownTestDb();
});

beforeEach(async () => {
  await prisma.rawInboundEmail.deleteMany();
  await prisma.userIssueEvent.deleteMany();
  await prisma.newsletterIssue.deleteMany();
  await prisma.subscription.deleteMany();
  await prisma.newsletterSender.deleteMany();
  // Addresses outlive their account on purpose — they are reservations, so a
  // deleted account never frees its address for reuse. Fixtures reuse one fixed
  // address, so the ledger has to be cleared explicitly or the second test
  // collides on the unique index.
  await prisma.accountAddress.deleteMany();
  await prisma.user.deleteMany();
});

/**
 * @param {string} inboundAddress
 */
async function createUser(inboundAddress = FIXTURE_RECIPIENT) {
  return prisma.user.create({
    data: {
      email: `owner-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`,
      // Forwarding mode routes through the account now, so a fixture user
      // without one is unreachable rather than merely incomplete.
      account: {
        create: {
          publicId: `acc_${Math.random().toString(16).slice(2).padEnd(32, '0').slice(0, 32)}`,
          addresses: { create: { address: inboundAddress, isPrimary: true } },
        },
      },
    },
    select: { id: true },
  });
}

/**
 * @param {string} fixture
 */
async function storeRawEmail(fixture, { envelopeRecipient } = {}) {
  const payload = await fixtureToPayload(fixture);
  // `OriginalRecipient` is the SMTP envelope — the address the message was
  // genuinely delivered to. The .eml fixtures carry only a `To:` header, which
  // is sender-written, so any test that expects delivery to grant something has
  // to say so explicitly here.
  if (envelopeRecipient) payload.OriginalRecipient = envelopeRecipient;
  return prisma.rawInboundEmail.create({
    data: { receivedAt: new Date(), rawPayload: payload, processedAt: null },
    select: { id: true },
  });
}

describe('processRawInboundEmail', () => {
  it('ingests a newsletter end to end: issue + sender + subscription + R2 artifacts', async () => {
    const user = await createUser();
    const raw = await storeRawEmail('substack-newsletter.eml');
    const signer = createFakeSigner();

    const result = await processRawInboundEmail(
      {
        prisma,
        signer,
        logger: silentLogger,
        ingestMode: 'forwarding',
        proxyBase: 'http://localhost:3000',
      },
      raw.id,
    );
    expect(result.outcome).toBe('stored');
    expect(result.created).toBe(true);

    const issue = await prisma.newsletterIssue.findUniqueOrThrow({
      where: { id: result.issueId },
    });
    expect(issue.subject).toBe('The State of SaaS in 2026');
    expect(issue.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(issue.htmlStorageKey).toBe(`issues/${issue.id}/sanitized.html`);
    expect(issue.rawStorageKey).toBe(`issues/${issue.id}/raw.html`);
    expect(issue.readTimeSeconds).toBeGreaterThan(0);

    // both artifacts uploaded; sanitized copy is tracker-free and proxied
    const keys = signer.calls.map((call) => call.key);
    expect(keys).toContain(issue.rawStorageKey);
    expect(keys).toContain(issue.htmlStorageKey);
    const sanitizedUpload = signer.calls.find((call) => call.key === issue.htmlStorageKey);
    expect(sanitizedUpload.body).not.toContain('open.substack.com');
    expect(sanitizedUpload.body).toContain('http://localhost:3000/proxy/image?url=');

    const sender = await prisma.newsletterSender.findUniqueOrThrow({
      where: { fromEmail: 'stratechery@substack.com' },
    });
    expect(sender.domain).toBe('substack.com');
    expect(sender.issueCount).toBe(1);
    expect(sender.lastSeenAt).not.toBeNull();

    const subscription = await prisma.subscription.findUniqueOrThrow({
      where: { userId_senderId: { userId: user.id, senderId: sender.id } },
    });
    expect(subscription.status).toBe('ACTIVE');
    expect(subscription.listUnsubscribeHttp).toContain('stratechery.substack.com');
    expect(subscription.listUnsubscribeMailto).toContain('mailto:');
    expect(subscription.listUnsubscribePost).toBe(true);
    expect(subscription.lastIssueAt).not.toBeNull();

    const processedRaw = await prisma.rawInboundEmail.findUniqueOrThrow({ where: { id: raw.id } });
    expect(processedRaw.processedAt).not.toBeNull();
    expect(processedRaw.classification).toBe('newsletter');
    expect(processedRaw.detectionScore).toBeGreaterThanOrEqual(70);
    expect(processedRaw.detectionSignals).toContain('list-unsubscribe:+40');
  });

  it('dedupes the same edition on contentHash and keeps one sender', async () => {
    await createUser();
    const signer = createFakeSigner();
    const deps = { prisma, signer, logger: silentLogger, ingestMode: 'forwarding' };

    const first = await storeRawEmail('substack-newsletter.eml');
    const second = await storeRawEmail('substack-newsletter.eml');
    const firstResult = await processRawInboundEmail(deps, first.id);
    const secondResult = await processRawInboundEmail(deps, second.id);

    expect(firstResult.created).toBe(true);
    expect(secondResult.created).toBe(false);
    expect(secondResult.issueId).toBe(firstResult.issueId);
    expect(await prisma.newsletterIssue.count()).toBe(1);
    expect(await prisma.newsletterSender.count()).toBe(1);
    expect(await prisma.subscription.count()).toBe(1);
  });

  it('discards a plain reply without creating an issue', async () => {
    await createUser();
    const raw = await storeRawEmail('plain-reply.eml');

    const result = await processRawInboundEmail(
      { prisma, signer: createFakeSigner(), logger: silentLogger, ingestMode: 'forwarding' },
      raw.id,
    );
    expect(result.outcome).toBe('discard');
    expect(await prisma.newsletterIssue.count()).toBe(0);
    expect(await prisma.newsletterSender.count()).toBe(0);

    const processedRaw = await prisma.rawInboundEmail.findUniqueOrThrow({ where: { id: raw.id } });
    expect(processedRaw.classification).toBe('discard');
    expect(processedRaw.processedAt).not.toBeNull();
  });

  it('silently discards mail for unknown recipients', async () => {
    await createUser('u-SomeoneElse@in.flimsi.app');
    const raw = await storeRawEmail('substack-newsletter.eml');

    const result = await processRawInboundEmail(
      { prisma, signer: createFakeSigner(), logger: silentLogger, ingestMode: 'forwarding' },
      raw.id,
    );
    expect(result.outcome).toBe('no-user');
    expect(await prisma.newsletterIssue.count()).toBe(0);

    const processedRaw = await prisma.rawInboundEmail.findUniqueOrThrow({ where: { id: raw.id } });
    expect(processedRaw.classification).toBe('discard');
    expect(processedRaw.detectionSignals).toContain('no-matching-user');
  });

  it('is idempotent for already-processed rows', async () => {
    await createUser();
    const raw = await storeRawEmail('substack-newsletter.eml');
    const deps = {
      prisma,
      signer: createFakeSigner(),
      logger: silentLogger,
      ingestMode: 'forwarding',
    };

    await processRawInboundEmail(deps, raw.id);
    const second = await processRawInboundEmail(deps, raw.id);
    expect(second.outcome).toBe('already-processed');
    expect(await prisma.newsletterIssue.count()).toBe(1);
  });
});

describe('new-edition notifications', () => {
  it('fires onIssueCreated with the recipient and issue when a newsletter lands', async () => {
    const user = await createUser();
    const raw = await storeRawEmail('substack-newsletter.eml');
    const calls = [];
    const onIssueCreated = (userId, issueId) => calls.push({ userId, issueId });

    const result = await processRawInboundEmail(
      {
        prisma,
        signer: createFakeSigner(),
        logger: silentLogger,
        ingestMode: 'forwarding',
        onIssueCreated,
      },
      raw.id,
    );

    expect(result.outcome).toBe('stored');
    expect(calls).toEqual([{ userId: user.id, issueId: result.issueId }]);
  });

  it('never lets a failing notification break ingestion', async () => {
    await createUser();
    const raw = await storeRawEmail('substack-newsletter.eml');
    const onIssueCreated = () => {
      throw new Error('push service exploded');
    };

    const result = await processRawInboundEmail(
      {
        prisma,
        signer: createFakeSigner(),
        logger: silentLogger,
        ingestMode: 'forwarding',
        onIssueCreated,
      },
      raw.id,
    );

    expect(result.outcome).toBe('stored');
    expect(await prisma.newsletterIssue.count()).toBe(1);
  });

  it('does not notify for a discarded (non-newsletter) email', async () => {
    await createUser();
    const raw = await storeRawEmail('plain-reply.eml');
    const calls = [];

    const result = await processRawInboundEmail(
      {
        prisma,
        signer: createFakeSigner(),
        logger: silentLogger,
        onIssueCreated: (userId, issueId) => calls.push({ userId, issueId }),
      },
      raw.id,
    );

    expect(result.outcome).toBe('discard');
    expect(calls).toHaveLength(0);
  });

  it('does not notify for an edition from an unsubscribed sender', async () => {
    await createUser();
    const signer = createFakeSigner();
    const calls = [];
    const deps = {
      prisma,
      signer,
      logger: silentLogger,
      ingestMode: 'forwarding',
      onIssueCreated: (userId, issueId) => calls.push({ userId, issueId }),
    };

    // First edition lands while subscribed — this one should notify.
    const first = await storeRawEmail('substack-newsletter.eml');
    await processRawInboundEmail(deps, first.id);
    expect(calls).toHaveLength(1);

    // User unsubscribes from the sender.
    await prisma.subscription.updateMany({ data: { status: 'UNSUBSCRIBED' } });

    // A new edition (distinct contentHash) from the same sender is auto-archived.
    const base = await fixtureToPayload('substack-newsletter.eml');
    const rawNext = await prisma.rawInboundEmail.create({
      data: {
        receivedAt: new Date(),
        rawPayload: { ...base, Subject: 'Issue two', MessageID: 'issue-2@substack.com' },
        processedAt: null,
      },
      select: { id: true },
    });
    const result = await processRawInboundEmail(deps, rawNext.id);

    expect(result.outcome).toBe('stored');
    expect(result.autoArchived).toBe(true);
    expect(calls).toHaveLength(1); // no new call for the unsubscribed edition
  });
});

describe('master-mode ingestion (INGEST_MODE=master)', () => {
  it('stores one global issue and upserts the sender without creating a subscription', async () => {
    // No user is created: master mode routes by sender, not per-user address.
    const raw = await storeRawEmail('substack-newsletter.eml');
    const signer = createFakeSigner();

    const result = await processRawInboundEmail(
      {
        prisma,
        signer,
        logger: silentLogger,
        proxyBase: 'http://localhost:3000',
        ingestMode: 'master',
      },
      raw.id,
    );

    expect(result.outcome).toBe('stored');
    expect(result.created).toBe(true);

    // Exactly one global issue, and it carries the real body artifacts.
    expect(await prisma.newsletterIssue.count()).toBe(1);
    const issue = await prisma.newsletterIssue.findUniqueOrThrow({ where: { id: result.issueId } });
    expect(issue.subject).toBe('The State of SaaS in 2026');
    expect(issue.htmlStorageKey).toBe(`issues/${issue.id}/sanitized.html`);

    // Sender upserted from the From header.
    const sender = await prisma.newsletterSender.findUniqueOrThrow({
      where: { fromEmail: 'stratechery@substack.com' },
    });
    expect(sender.domain).toBe('substack.com');
    expect(sender.issueCount).toBe(1);
    expect(issue.senderId).toBe(sender.id);

    // No recipient in master mode → no subscription.
    expect(await prisma.subscription.count()).toBe(0);
  });

  it('dedupes repeat deliveries of the same edition onto one global issue', async () => {
    const first = await storeRawEmail('substack-newsletter.eml');
    const second = await storeRawEmail('substack-newsletter.eml');
    const deps = { prisma, signer: createFakeSigner(), logger: silentLogger, ingestMode: 'master' };

    const firstResult = await processRawInboundEmail(deps, first.id);
    const secondResult = await processRawInboundEmail(deps, second.id);

    expect(firstResult.created).toBe(true);
    expect(secondResult.created).toBe(false);
    expect(secondResult.issueId).toBe(firstResult.issueId);
    expect(await prisma.newsletterIssue.count()).toBe(1);
    expect(await prisma.newsletterSender.count()).toBe(1);
    expect(await prisma.subscription.count()).toBe(0);
  });

  it('does not fire onIssueCreated in master mode (no single recipient)', async () => {
    const raw = await storeRawEmail('substack-newsletter.eml');
    const calls = [];

    const result = await processRawInboundEmail(
      {
        prisma,
        signer: createFakeSigner(),
        logger: silentLogger,
        ingestMode: 'master',
        onIssueCreated: (userId, issueId) => calls.push({ userId, issueId }),
      },
      raw.id,
    );

    expect(result.outcome).toBe('stored');
    expect(calls).toHaveLength(0);
  });
});

describe('master-mode edition fan-out', () => {
  /**
   * Pre-create the sender (so subscriptions can attach) plus `statuses.length`
   * users each subscribed with the given status. Ingestion later upserts onto
   * this same sender row (keyed by fromEmail).
   *
   * @param {string[]} statuses
   */
  async function seedSenderWithSubscribers(statuses) {
    const sender = await prisma.newsletterSender.create({
      data: {
        fromEmail: 'stratechery@substack.com',
        fromName: 'Stratechery',
        domain: 'substack.com',
      },
      select: { id: true },
    });
    const subscribers = [];
    for (let i = 0; i < statuses.length; i++) {
      const user = await prisma.user.create({
        data: {
          email: `sub-${i}-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`,
        },
        select: { id: true },
      });
      await prisma.subscription.create({
        data: { userId: user.id, senderId: sender.id, status: statuses[i] },
      });
      subscribers.push({ userId: user.id, status: statuses[i] });
    }
    return { sender, subscribers };
  }

  it('notifies every active subscriber and skips the unsubscribed one', async () => {
    const { subscribers } = await seedSenderWithSubscribers([
      'ACTIVE',
      'ACTIVE',
      'ACTIVE',
      'UNSUBSCRIBED',
    ]);
    const activeUserIds = subscribers.filter((s) => s.status === 'ACTIVE').map((s) => s.userId);

    const calls = [];
    const raw = await storeRawEmail('substack-newsletter.eml');
    const result = await processRawInboundEmail(
      {
        prisma,
        signer: createFakeSigner(),
        logger: silentLogger,
        ingestMode: 'master',
        onIssueCreated: (userId, issueId) => calls.push({ userId, issueId }),
      },
      raw.id,
    );

    expect(result.outcome).toBe('stored');
    expect(result.created).toBe(true);
    expect(result.notified).toBe(3);
    // exactly the three active subscribers, no duplicates, unsubscribed skipped
    expect(new Set(calls.map((c) => c.userId))).toEqual(new Set(activeUserIds));
    expect(calls).toHaveLength(3);
    // every push points at the one global issue
    for (const call of calls) expect(call.issueId).toBe(result.issueId);
  });

  it('does not re-fan-out on a duplicate delivery of the same edition', async () => {
    await seedSenderWithSubscribers(['ACTIVE', 'ACTIVE']);

    const calls = [];
    const deps = {
      prisma,
      signer: createFakeSigner(),
      logger: silentLogger,
      ingestMode: 'master',
      onIssueCreated: (userId, issueId) => calls.push({ userId, issueId }),
    };

    const first = await storeRawEmail('substack-newsletter.eml');
    const second = await storeRawEmail('substack-newsletter.eml');
    const firstResult = await processRawInboundEmail(deps, first.id);
    const secondResult = await processRawInboundEmail(deps, second.id);

    expect(firstResult.created).toBe(true);
    expect(firstResult.notified).toBe(2);
    expect(secondResult.created).toBe(false);
    expect(secondResult.notified).toBe(0);
    // still only the first edition's two pushes — the duplicate added none
    expect(calls).toHaveLength(2);
  });

  it('never lets a failing subscriber push break ingestion', async () => {
    await seedSenderWithSubscribers(['ACTIVE', 'ACTIVE', 'ACTIVE']);

    const raw = await storeRawEmail('substack-newsletter.eml');
    const result = await processRawInboundEmail(
      {
        prisma,
        signer: createFakeSigner(),
        logger: silentLogger,
        ingestMode: 'master',
        onIssueCreated: () => {
          throw new Error('push service exploded');
        },
      },
      raw.id,
    );

    expect(result.outcome).toBe('stored');
    expect(result.created).toBe(true);
    // ingestion still stored the one global issue despite every push throwing
    expect(await prisma.newsletterIssue.count()).toBe(1);
  });
});

describe('sender frequency classification', () => {
  it('classifies a daily sender after several issues', async () => {
    await createUser();
    const signer = createFakeSigner();
    const base = await fixtureToPayload('substack-newsletter.eml');

    for (let day = 0; day < 4; day++) {
      const payload = {
        ...base,
        Subject: `Daily issue ${day}`,
        Date: new Date(Date.UTC(2026, 5, 1 + day, 12, 0, 0)).toUTCString(),
        MessageID: `daily-${day}@substack.com`,
      };
      const raw = await prisma.rawInboundEmail.create({
        data: { receivedAt: new Date(), rawPayload: payload, processedAt: null },
        select: { id: true },
      });
      await processRawInboundEmail(
        { prisma, signer, logger: silentLogger, ingestMode: 'forwarding' },
        raw.id,
      );
    }

    const sender = await prisma.newsletterSender.findUniqueOrThrow({
      where: { fromEmail: 'stratechery@substack.com' },
    });
    expect(sender.issueCount).toBe(4);
    expect(sender.frequency).toBe('daily');
    expect(await prisma.subscription.count()).toBe(1);
  });
});

describe('master-mode account attribution', () => {
  const RECIPIENT = 'u-Ab3dEf9z@in.flimsi.app';

  /** Master-mode deps; the fixture's To: is the account's own address. */
  function masterDeps(extra = {}) {
    return {
      prisma,
      signer: createFakeSigner(),
      logger: silentLogger,
      ingestMode: 'master',
      ...extra,
    };
  }

  // The point of the account tier: master mode routes by sender, so a reader
  // whose subscription row is missing would never see an edition addressed
  // straight to them. Resolving the recipient puts them in the fan-out.
  it('subscribes the resolved account so the fan-out reaches them', async () => {
    const user = await createUser(RECIPIENT);
    const raw = await storeRawEmail('substack-newsletter.eml', {
      envelopeRecipient: RECIPIENT,
    });
    const calls = [];

    const result = await processRawInboundEmail(
      masterDeps({ onIssueCreated: (userId, issueId) => calls.push({ userId, issueId }) }),
      raw.id,
    );

    expect(result.outcome).toBe('stored');
    // Still ONE global issue — attribution must not change the storage shape,
    // or per-edition insights would multiply by subscriber count.
    expect(await prisma.newsletterIssue.count()).toBe(1);

    const sub = await prisma.subscription.findFirstOrThrow({ where: { userId: user.id } });
    expect(sub.status).toBe('ACTIVE');
    expect(calls).toEqual([{ userId: user.id, issueId: result.issueId }]);

    const stored = await prisma.rawInboundEmail.findUniqueOrThrow({ where: { id: raw.id } });
    expect(stored.accountId).not.toBeNull();
  });

  it('leaves master routing untouched when no account owns the recipient', async () => {
    const raw = await storeRawEmail('substack-newsletter.eml');

    const result = await processRawInboundEmail(masterDeps(), raw.id);

    expect(result.outcome).toBe('stored');
    expect(await prisma.newsletterIssue.count()).toBe(1);
    expect(await prisma.subscription.count()).toBe(0);
    const stored = await prisma.rawInboundEmail.findUniqueOrThrow({ where: { id: raw.id } });
    expect(stored.accountId).toBeNull();
  });

  // Suspect mail is ingested but must never create trust: otherwise anyone who
  // learned an address could push senders into that reader's following list.
  it('does not subscribe the account for suspect mail', async () => {
    await createUser(RECIPIENT);
    const payload = await fixtureToPayload('substack-newsletter.eml');
    const raw = await prisma.rawInboundEmail.create({
      data: {
        receivedAt: new Date(),
        rawPayload: payload,
        processedAt: null,
        authVerdict: 'suspect',
      },
      select: { id: true },
    });

    const result = await processRawInboundEmail(masterDeps(), raw.id);

    expect(result.outcome).toBe('stored');
    expect(await prisma.subscription.count()).toBe(0);
  });

  it('does not reactivate a subscription the user unsubscribed from', async () => {
    const user = await createUser(RECIPIENT);
    const sender = await prisma.newsletterSender.create({
      data: {
        fromEmail: 'stratechery@substack.com',
        fromName: 'Stratechery',
        domain: 'substack.com',
      },
    });
    await prisma.subscription.create({
      data: { userId: user.id, senderId: sender.id, status: 'UNSUBSCRIBED' },
    });

    const raw = await storeRawEmail('substack-newsletter.eml');
    await processRawInboundEmail(masterDeps(), raw.id);

    const sub = await prisma.subscription.findFirstOrThrow({ where: { userId: user.id } });
    expect(sub.status).toBe('UNSUBSCRIBED');
  });

  // Rotation is only survivable if publishers holding the old address still
  // reach the reader.
  it('routes mail sent to a retired address inside its grace window', async () => {
    const user = await createUser('u-current1@in.nevarroapp.com');
    const account = await prisma.account.findUniqueOrThrow({ where: { userId: user.id } });
    await prisma.accountAddress.create({
      data: {
        accountId: account.id,
        address: RECIPIENT,
        isPrimary: false,
        retiredAt: new Date(Date.now() - 86400000),
        graceUntil: new Date(Date.now() + 86400000),
      },
    });

    const raw = await storeRawEmail('substack-newsletter.eml', {
      envelopeRecipient: RECIPIENT,
    });
    const result = await processRawInboundEmail(masterDeps(), raw.id);

    expect(result.outcome).toBe('stored');
    const sub = await prisma.subscription.findFirstOrThrow({ where: { userId: user.id } });
    expect(sub.status).toBe('ACTIVE');
  });

  // The attack this gate exists to stop.
  //
  // Under master mode the envelope is the shared ingest address, which belongs
  // to no account, so header resolution is the only tier that ever fires. `To:`
  // is written by the sender. Anyone who learned a reader's inbound address
  // could therefore mail `To: u-victim@…` from a domain they control, pass
  // DMARC (free, for your own domain — so the mail is not `suspect`), and have
  // an ACTIVE subscription to themselves written into that reader's account,
  // with the edition and a push notification to match. It also bypassed
  // SUBSCRIBE_DAILY_LIMIT.
  //
  // The edition is still ingested and still attributed; what it must not do is
  // create a subscription that did not already exist.
  it('does not subscribe an account named only in a sender-written To: header', async () => {
    const user = await createUser(RECIPIENT);
    // No envelopeRecipient: the fixture's `To:` is the only thing naming them.
    const raw = await storeRawEmail('substack-newsletter.eml');
    const calls = [];

    const result = await processRawInboundEmail(
      masterDeps({ onIssueCreated: (userId, issueId) => calls.push({ userId, issueId }) }),
      raw.id,
    );

    expect(result.outcome).toBe('stored');
    expect(await prisma.subscription.count({ where: { userId: user.id } })).toBe(0);
    expect(calls).toEqual([]);
  });

  // The flip side: a header match still attributes the delivery, and a reader
  // who *already* subscribes is unaffected — the legitimate case where a
  // publisher writes the subscriber's address into `To:` keeps working.
  it('still delivers to a header-named account that already subscribes', async () => {
    const user = await createUser(RECIPIENT);
    // Must match the fixture's `From:` exactly, or ingestion mints a second
    // sender and the pre-existing subscription would not be the one under test.
    const sender = await prisma.newsletterSender.create({
      data: {
        fromEmail: 'stratechery@substack.com',
        fromName: 'Stratechery by Ben Thompson',
        domain: 'substack.com',
      },
      select: { id: true },
    });
    await prisma.subscription.create({
      data: { userId: user.id, senderId: sender.id, status: 'ACTIVE' },
    });

    const raw = await storeRawEmail('substack-newsletter.eml');
    const calls = [];
    const result = await processRawInboundEmail(
      masterDeps({ onIssueCreated: (userId, issueId) => calls.push({ userId, issueId }) }),
      raw.id,
    );

    expect(result.outcome).toBe('stored');
    const stored = await prisma.rawInboundEmail.findUniqueOrThrow({ where: { id: raw.id } });
    expect(stored.accountId).not.toBeNull();
  });
});
