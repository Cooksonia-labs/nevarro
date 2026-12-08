import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { createFakeSigner } from './helpers/test-server.js';
import { processRawInboundEmail } from '../src/workers/email-ingestion-worker.js';

/**
 * Tier 0.75 — binding a **bare-address** delivery to a subscription by the
 * sending domain.
 *
 * The bug these cover: Morning Brew rejects plus-addressing, so its editions
 * arrive at `u-XXXX@in.nevarroapp.com` with no alias to say which subscription
 * they belong to. Before the binding they fell through to master ingestion,
 * which stores one global edition and fans it out — leaving the reader's actual
 * subscription untouched and `deliveredToUserId` null on a copy addressed to
 * exactly one person.
 *
 * Every test here is written against the *whole* processor rather than the pure
 * chooser, because the thing at risk is the routing decision, not the predicate.
 * The pure gates have their own unit test alongside.
 */

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

const READER_ADDRESS = 'u-bind0001@in.nevarroapp.com';
const OTHER_ADDRESS = 'u-bind0002@in.nevarroapp.com';

/** A real Morning Brew edition, shaped like the one measured in production. */
function editionFrom(fromEmail, recipient, over = {}) {
  return {
    MessageID: `msg-${Math.random().toString(36).slice(2)}`,
    From: `Morning Brew <${fromEmail}>`,
    FromName: 'Morning Brew',
    To: recipient,
    OriginalRecipient: recipient,
    Subject: '☕️ Fanciful food',
    TextBody: 'The daily business newsletter, at readable length, with real editorial content.',
    HtmlBody: '<p>The daily business newsletter, at readable length, with real editorial.</p>',
    Date: '2026-09-03T09:54:01.000Z',
    Headers: [
      { Name: 'List-Unsubscribe', Value: '<https://link.morningbrew.com/oc/abc>' },
      { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' },
      { Name: 'Precedence', Value: 'bulk' },
    ],
    ...over,
  };
}

describe('inbound routing by sending domain (bare address, no alias)', () => {
  let prisma;
  let deps;

  beforeAll(async () => {
    prisma = await setupTestDb();
    deps = { prisma, signer: createFakeSigner(), logger, ingestMode: 'master' };
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  beforeEach(async () => {
    await prisma.rawInboundEmail.deleteMany();
    await prisma.userIssueEvent.deleteMany();
    await prisma.newsletterIssue.deleteMany();
    await prisma.subscriptionEvent.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.newsletterSource.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.accountAddress.deleteMany();
    await prisma.account.deleteMany();
    await prisma.user.deleteMany();
    logger.info.mockClear();
    logger.warn.mockClear();
  });

  async function createReader(inboundAddress) {
    return prisma.user.create({
      data: {
        email: `reader-${Math.random().toString(36).slice(2)}@example.com`,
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
   * A subscription in the shape the one-click tap leaves behind: a synthetic
   * discovery sender, a catalogued source carrying the real publication domain,
   * an alias the publisher refused, and a non-terminal subscribe state.
   */
  async function subscribe(
    userId,
    {
      domain,
      slug,
      subscribeState = 'VERIFYING',
      withSource = true,
      // Minted by the one-click tap before it contacts a publisher. A row
      // without one was created by ingestion and is never a bind target.
      alias = `u-bind0001+${slug}@in.nevarroapp.com`,
      status = 'ACTIVE',
      provisionState = 'PENDING',
    } = {},
  ) {
    const sender = await prisma.newsletterSender.create({
      data: {
        fromEmail: `feed+${slug}@discovered.flimsi.local`,
        fromName: slug,
        domain,
      },
    });
    const source = withSource
      ? await prisma.newsletterSource.create({
          data: { domain, name: slug, senderId: sender.id },
        })
      : null;
    return prisma.subscription.create({
      data: {
        userId,
        senderId: sender.id,
        ...(source ? { sourceId: source.id } : {}),
        status,
        provisionState,
        provisionUpdatedAt: new Date(),
        subscribeState,
        ...(alias ? { ingestAddress: alias } : {}),
      },
    });
  }

  /**
   * Record a prior binding exactly as `resolveSenderBinding` writes one — same
   * reason format, same same-state event shape. Hand-writing the string here
   * rather than importing `bindingReason` is deliberate: it is what pins the
   * format, so a change to it has to be a change to this line too.
   */
  async function priorBinding(subscription, host) {
    return prisma.subscriptionEvent.create({
      data: {
        subscriptionId: subscription.id,
        fromState: subscription.subscribeState,
        toState: subscription.subscribeState,
        reason: `sender-binding host=${host} matched=${host} kind=host state=ACTIVE candidates=1`,
      },
    });
  }

  async function storeRaw(payload) {
    return prisma.rawInboundEmail.create({
      data: {
        receivedAt: new Date(),
        rawPayload: payload,
        processedAt: null,
        authVerdict: 'pass',
      },
    });
  }

  // ── 1. The bug ───────────────────────────────────────────────────────────
  it('attaches a bare-address edition to the matching subscription', async () => {
    const reader = await createReader(READER_ADDRESS);
    const subscription = await subscribe(reader.id, {
      domain: 'morningbrew.com',
      slug: 'morningbrew-com',
    });

    const raw = await storeRaw(editionFrom('crew@morningbrew.com', READER_ADDRESS));
    const result = await processRawInboundEmail(deps, raw.id);

    expect(result.outcome).toBe('stored');
    expect(result.mode).toBe('sender-binding');

    // The edition is marked as this reader's personalized copy — the whole
    // point. Without it the copy is readable by anyone subscribed to the
    // sender, because authorization is otherwise self-service (F-1).
    const issue = await prisma.newsletterIssue.findUniqueOrThrow({
      where: { id: result.issueId },
      select: { deliveredToUserId: true },
    });
    expect(issue.deliveredToUserId).toBe(reader.id);

    const rawAfter = await prisma.rawInboundEmail.findUniqueOrThrow({ where: { id: raw.id } });
    expect(rawAfter.subscriptionId).toBe(subscription.id);

    // The delivery is what proves the signup worked.
    const after = await prisma.subscription.findUniqueOrThrow({
      where: { id: subscription.id },
      select: { provisionState: true, lastIssueAt: true },
    });
    expect(after.provisionState).toBe('ACTIVE');
    expect(after.lastIssueAt).not.toBeNull();

    // And the bind is auditable, with the evidence that justified it.
    const events = await prisma.subscriptionEvent.findMany({
      where: { subscriptionId: subscription.id },
    });
    const binding = events.find((event) => event.reason.startsWith('sender-binding '));
    expect(binding).toBeDefined();
    expect(binding.reason).toContain('host=morningbrew.com');
    expect(binding.reason).toContain('kind=host');
  });

  // ── 2. An unrelated sender binds to nothing ──────────────────────────────
  it('binds nothing when the sender matches no subscription of that reader', async () => {
    const reader = await createReader(READER_ADDRESS);
    await subscribe(reader.id, { domain: 'morningbrew.com', slug: 'morningbrew-com' });

    const raw = await storeRaw(editionFrom('news@someotherpublisher.com', READER_ADDRESS));
    const result = await processRawInboundEmail(deps, raw.id);

    // Still delivered — it falls through to master ingestion, exactly as before
    // — but attached to no subscription and owned by nobody.
    expect(result.mode).toBe('master');
    const rawAfter = await prisma.rawInboundEmail.findUniqueOrThrow({ where: { id: raw.id } });
    expect(rawAfter.subscriptionId).toBeNull();
    const issue = await prisma.newsletterIssue.findUniqueOrThrow({
      where: { id: result.issueId },
      select: { deliveredToUserId: true },
    });
    expect(issue.deliveredToUserId).toBeNull();
  });

  // ── 3. Another reader's address never reaches this reader's subscription ──
  it("does not attach to a different reader's subscription", async () => {
    const reader = await createReader(READER_ADDRESS);
    const subscription = await subscribe(reader.id, {
      domain: 'morningbrew.com',
      slug: 'morningbrew-com',
    });
    const stranger = await createReader(OTHER_ADDRESS);

    // Same publisher, same publication — delivered to somebody else's address.
    const raw = await storeRaw(editionFrom('crew@morningbrew.com', OTHER_ADDRESS));
    const result = await processRawInboundEmail(deps, raw.id);

    const rawAfter = await prisma.rawInboundEmail.findUniqueOrThrow({ where: { id: raw.id } });
    expect(rawAfter.subscriptionId).not.toBe(subscription.id);
    const issue = await prisma.newsletterIssue.findUniqueOrThrow({
      where: { id: result.issueId },
      select: { deliveredToUserId: true },
    });
    expect(issue.deliveredToUserId).not.toBe(reader.id);

    // The stranger holds no matching subscription, so nothing was bound at all.
    expect(result.mode).toBe('master');
    expect(issue.deliveredToUserId).toBeNull();
    expect(stranger.id).not.toBe(reader.id);
  });

  // ── 4. Domain near-misses ────────────────────────────────────────────────
  it.each([
    ['a prefixed lookalike', 'crew@notmorningbrew.com'],
    ['a suffixed lookalike', 'crew@morningbrew.com.evil.co'],
    ['the publication as a subdomain label of another registrable domain', 'x@morningbrew.com.co'],
  ])('refuses %s', async (_label, fromEmail) => {
    const reader = await createReader(READER_ADDRESS);
    await subscribe(reader.id, { domain: 'morningbrew.com', slug: 'morningbrew-com' });

    const raw = await storeRaw(editionFrom(fromEmail, READER_ADDRESS));
    const result = await processRawInboundEmail(deps, raw.id);

    expect(result.mode).toBe('master');
    const rawAfter = await prisma.rawInboundEmail.findUniqueOrThrow({ where: { id: raw.id } });
    expect(rawAfter.subscriptionId).toBeNull();
  });

  // ── 5. Nothing in flight ─────────────────────────────────────────────────
  it.each([['CANCELLED'], ['NEEDS_HUMAN'], ['LAPSED']])(
    'refuses to bind when the only match is %s',
    async (subscribeState) => {
      const reader = await createReader(READER_ADDRESS);
      const subscription = await subscribe(reader.id, {
        domain: 'morningbrew.com',
        slug: 'morningbrew-com',
        subscribeState,
      });

      const raw = await storeRaw(editionFrom('crew@morningbrew.com', READER_ADDRESS));
      const result = await processRawInboundEmail(deps, raw.id);

      expect(result.mode).toBe('master');
      const rawAfter = await prisma.rawInboundEmail.findUniqueOrThrow({ where: { id: raw.id } });
      expect(rawAfter.subscriptionId).toBeNull();
      const events = await prisma.subscriptionEvent.findMany({
        where: { subscriptionId: subscription.id },
      });
      expect(events.filter((e) => e.reason.startsWith('sender-binding '))).toHaveLength(0);
    },
  );

  // A null `subscribeState` has no database-level case: the column is
  // non-nullable with a `REQUESTED` default, so Prisma refuses the insert. The
  // predicate still handles null — `PendingSignup` types it nullable for rows
  // read through older select shapes — and `tests/sender-binding.test.ts`
  // covers it where it can actually be constructed.

  // ── The envelope is the trust boundary ───────────────────────────────────
  it('refuses a header-only recipient match', async () => {
    const reader = await createReader(READER_ADDRESS);
    await subscribe(reader.id, { domain: 'morningbrew.com', slug: 'morningbrew-com' });

    // `To:` says the reader; the envelope says a shared address that belongs to
    // no account. Anyone can write a `To:` header.
    const raw = await storeRaw(
      editionFrom('crew@morningbrew.com', READER_ADDRESS, {
        OriginalRecipient: 'shared@in.nevarroapp.com',
      }),
    );
    const result = await processRawInboundEmail(deps, raw.id);

    expect(result.mode).toBe('master');
    const rawAfter = await prisma.rawInboundEmail.findUniqueOrThrow({ where: { id: raw.id } });
    expect(rawAfter.subscriptionId).toBeNull();
  });

  it('refuses to bind suspect mail', async () => {
    const reader = await createReader(READER_ADDRESS);
    await subscribe(reader.id, { domain: 'morningbrew.com', slug: 'morningbrew-com' });

    const raw = await prisma.rawInboundEmail.create({
      data: {
        receivedAt: new Date(),
        rawPayload: editionFrom('crew@morningbrew.com', READER_ADDRESS),
        processedAt: null,
        authVerdict: 'suspect',
      },
    });
    const result = await processRawInboundEmail(deps, raw.id);

    expect(result.mode).toBe('master');
    const rawAfter = await prisma.rawInboundEmail.findUniqueOrThrow({ where: { id: raw.id } });
    expect(rawAfter.subscriptionId).toBeNull();
  });

  // ── Platform collapse ────────────────────────────────────────────────────
  it('refuses when two subscriptions share a registrable domain', async () => {
    const reader = await createReader(READER_ADDRESS);
    await subscribe(reader.id, { domain: 'alpha.substack.com', slug: 'alpha' });
    await subscribe(reader.id, { domain: 'beta.substack.com', slug: 'beta' });

    // `registrableDomain` folds both onto `substack.com`; choosing either would
    // file one publication's edition under the other.
    const raw = await storeRaw(editionFrom('alpha@substack.com', READER_ADDRESS));
    const result = await processRawInboundEmail(deps, raw.id);

    expect(result.mode).toBe('master');
    const rawAfter = await prisma.rawInboundEmail.findUniqueOrThrow({ where: { id: raw.id } });
    expect(rawAfter.subscriptionId).toBeNull();
  });

  it('binds the exact host when a registrable-domain sibling also exists', async () => {
    const reader = await createReader(READER_ADDRESS);
    const alpha = await subscribe(reader.id, { domain: 'alpha.substack.com', slug: 'alpha' });
    await subscribe(reader.id, { domain: 'beta.substack.com', slug: 'beta' });

    const raw = await storeRaw(editionFrom('posts@alpha.substack.com', READER_ADDRESS));
    const result = await processRawInboundEmail(deps, raw.id);

    expect(result.mode).toBe('sender-binding');
    const rawAfter = await prisma.rawInboundEmail.findUniqueOrThrow({ where: { id: raw.id } });
    expect(rawAfter.subscriptionId).toBe(alpha.id);
  });

  // ── The duplicate ingestion creates must not block the real row ──────────
  it('binds the tapped subscription past the duplicate ingestion created', async () => {
    const reader = await createReader(READER_ADDRESS);
    const tapped = await subscribe(reader.id, {
      domain: 'morningbrew.com',
      slug: 'morningbrew-com',
      subscribeState: 'RUNG_DOWN',
    });
    // What ingestion did on 2026-09-03 when the first unbound edition arrived:
    // minted a `crew@morningbrew.com` sender and a subscription to it, with no
    // alias and no catalog row. Both then matched the host exactly.
    const born = await prisma.newsletterSender.create({
      data: {
        fromEmail: 'crew@morningbrew.com',
        fromName: 'Morning Brew',
        domain: 'morningbrew.com',
      },
    });
    await prisma.subscription.create({
      data: { userId: reader.id, senderId: born.id, status: 'ACTIVE', subscribeState: 'REQUESTED' },
    });

    const raw = await storeRaw(editionFrom('crew@morningbrew.com', READER_ADDRESS));
    const result = await processRawInboundEmail(deps, raw.id);

    expect(result.mode).toBe('sender-binding');
    const rawAfter = await prisma.rawInboundEmail.findUniqueOrThrow({ where: { id: raw.id } });
    expect(rawAfter.subscriptionId).toBe(tapped.id);
  });

  it('refuses when the only match is a subscription ingestion created', async () => {
    const reader = await createReader(READER_ADDRESS);
    await subscribe(reader.id, {
      domain: 'morningbrew.com',
      slug: 'morningbrew-com',
      alias: null,
      withSource: false,
    });

    const raw = await storeRaw(editionFrom('crew@morningbrew.com', READER_ADDRESS));
    const result = await processRawInboundEmail(deps, raw.id);

    expect(result.mode).toBe('master');
    const rawAfter = await prisma.rawInboundEmail.findUniqueOrThrow({ where: { id: raw.id } });
    expect(rawAfter.subscriptionId).toBeNull();
  });

  // ── Condition 3's prior-binding alternative ──────────────────────────────
  describe('a second edition, after the signup has finished', () => {
    it('still attributes to the reader when a prior binding is recorded', async () => {
      const reader = await createReader(READER_ADDRESS);
      // ACTIVE is terminal: without the prior-binding alternative this delivery
      // falls through to master storage with deliveredToUserId null.
      const sub = await subscribe(reader.id, {
        domain: 'morningbrew.com',
        slug: 'morningbrew-com',
        subscribeState: 'ACTIVE',
      });
      await priorBinding(sub, 'morningbrew.com');

      const raw = await storeRaw(editionFrom('crew@morningbrew.com', READER_ADDRESS));
      const result = await processRawInboundEmail(deps, raw.id);

      expect(result.mode).toBe('sender-binding');
      const issue = await prisma.newsletterIssue.findUniqueOrThrow({
        where: { id: result.issueId },
        select: { deliveredToUserId: true },
      });
      expect(issue.deliveredToUserId).toBe(reader.id);
    });

    it('does not bind a finished signup that was never bound to this sender', async () => {
      const reader = await createReader(READER_ADDRESS);
      await subscribe(reader.id, {
        domain: 'morningbrew.com',
        slug: 'morningbrew-com',
        subscribeState: 'ACTIVE',
      });
      // No prior binding recorded. A terminal state alone is not a licence.

      const raw = await storeRaw(editionFrom('crew@morningbrew.com', READER_ADDRESS));
      const result = await processRawInboundEmail(deps, raw.id);

      expect(result.mode).toBe('master');
      const rawAfter = await prisma.rawInboundEmail.findUniqueOrThrow({ where: { id: raw.id } });
      expect(rawAfter.subscriptionId).toBeNull();
    });

    it("one reader's binding never attaches that sender to another reader", async () => {
      const alice = await createReader(READER_ADDRESS);
      const aliceSub = await subscribe(alice.id, {
        domain: 'morningbrew.com',
        slug: 'morningbrew-com',
        subscribeState: 'ACTIVE',
      });
      await priorBinding(aliceSub, 'morningbrew.com');

      // Bob holds a finished Morning Brew signup of his own, with no binding.
      const bob = await createReader(OTHER_ADDRESS);
      const bobSub = await prisma.subscription.create({
        data: {
          userId: bob.id,
          senderId: aliceSub.senderId,
          status: 'ACTIVE',
          provisionState: 'PENDING',
          subscribeState: 'ACTIVE',
          ingestAddress: 'u-bind0002+morningbrew-com@in.nevarroapp.com',
        },
      });

      // Delivered to Bob's address.
      const raw = await storeRaw(editionFrom('crew@morningbrew.com', OTHER_ADDRESS));
      const result = await processRawInboundEmail(deps, raw.id);

      // Alice's recorded binding is hers. Bob has none, so nothing binds.
      expect(result.mode).toBe('master');
      const rawAfter = await prisma.rawInboundEmail.findUniqueOrThrow({ where: { id: raw.id } });
      expect(rawAfter.subscriptionId).toBeNull();
      expect(rawAfter.subscriptionId).not.toBe(aliceSub.id);
      expect(rawAfter.subscriptionId).not.toBe(bobSub.id);
    });

    it.each([
      ['the reader unsubscribed', { status: 'UNSUBSCRIBED' }],
      ['provisioning was cancelled', { provisionState: 'CANCELLED' }],
    ])('stops working once %s', async (_label, over) => {
      const reader = await createReader(READER_ADDRESS);
      const sub = await subscribe(reader.id, {
        domain: 'morningbrew.com',
        slug: 'morningbrew-com',
        subscribeState: 'ACTIVE',
        ...over,
      });
      await priorBinding(sub, 'morningbrew.com');

      const raw = await storeRaw(editionFrom('crew@morningbrew.com', READER_ADDRESS));
      const result = await processRawInboundEmail(deps, raw.id);

      expect(result.mode).toBe('master');
      const rawAfter = await prisma.rawInboundEmail.findUniqueOrThrow({ where: { id: raw.id } });
      expect(rawAfter.subscriptionId).toBeNull();
    });

    it('does not let a binding to one host admit a lookalike domain', async () => {
      const reader = await createReader(READER_ADDRESS);
      const sub = await subscribe(reader.id, {
        domain: 'notmorningbrew.com',
        slug: 'notmorningbrew-com',
        subscribeState: 'ACTIVE',
      });
      // The reader really was bound to morningbrew.com once, on this row.
      await priorBinding(sub, 'morningbrew.com');

      // A substring check on the stored reason would match this sender.
      const raw = await storeRaw(editionFrom('crew@notmorningbrew.com', READER_ADDRESS));
      const result = await processRawInboundEmail(deps, raw.id);

      expect(result.mode).toBe('master');
      const rawAfter = await prisma.rawInboundEmail.findUniqueOrThrow({ where: { id: raw.id } });
      expect(rawAfter.subscriptionId).toBeNull();
    });
  });

  // ── The publication facts a duplicate row was missing ────────────────────
  it('fills sourceId and deliverySource onto a row ingestion minted bare', async () => {
    const reader = await createReader(READER_ADDRESS);
    const tapped = await subscribe(reader.id, {
      domain: 'morningbrew.com',
      slug: 'morningbrew-com',
    });
    // Exactly what the master path leaves behind: sender known, publication not.
    const bornSender = await prisma.newsletterSender.create({
      data: {
        fromEmail: 'crew@morningbrew.com',
        fromName: 'Morning Brew',
        domain: 'morningbrew.com',
      },
    });
    const born = await prisma.subscription.create({
      data: { userId: reader.id, senderId: bornSender.id, status: 'ACTIVE' },
    });
    expect(born.sourceId).toBeNull();
    expect(born.deliverySource).toBe('UNKNOWN');

    const raw = await storeRaw(editionFrom('crew@morningbrew.com', READER_ADDRESS));
    expect((await processRawInboundEmail(deps, raw.id)).mode).toBe('sender-binding');

    const after = await prisma.subscription.findUniqueOrThrow({ where: { id: born.id } });
    // Without these, `supersededSendersFor` can never link the two rows and the
    // reader keeps seeing the feed excerpts alongside the real edition.
    expect(after.sourceId).toBe(tapped.sourceId);
    expect(after.deliverySource).toBe('PUBLISHER');
    expect(after.deliverySourceInferred).toBe(false);
    expect(after.provisionUpdatedAt).not.toBeNull();
    // And the reader's own decision is still untouched.
    expect(after.status).toBe('ACTIVE');
  });

  it('does not relabel a row that already names a different publication', async () => {
    const reader = await createReader(READER_ADDRESS);
    await subscribe(reader.id, { domain: 'morningbrew.com', slug: 'morningbrew-com' });

    // The publisher's real sender, on a subscription that already names a
    // publication. `NewsletterSource.domain` is unique, so the other source is
    // a genuinely different publication — a newsletter that changed domains
    // and kept its sending address is the realistic shape.
    const bornSender = await prisma.newsletterSender.create({
      data: {
        fromEmail: 'crew@morningbrew.com',
        fromName: 'Morning Brew',
        domain: 'morningbrew.com',
      },
    });
    const otherSource = await prisma.newsletterSource.create({
      data: { domain: 'retailbrew.com', name: 'Retail Brew', senderId: bornSender.id },
    });
    const born = await prisma.subscription.create({
      data: {
        userId: reader.id,
        senderId: bornSender.id,
        status: 'ACTIVE',
        sourceId: otherSource.id,
      },
    });

    const raw = await storeRaw(editionFrom('crew@morningbrew.com', READER_ADDRESS));
    await processRawInboundEmail(deps, raw.id);

    const after = await prisma.subscription.findUniqueOrThrow({ where: { id: born.id } });
    // Fill means fill, not overwrite. A row that already knows which
    // publication it belongs to keeps that answer — relabelling it would point
    // supersession at the wrong pair of senders.
    expect(after.sourceId).toBe(otherSource.id);
  });

  it('never revives a subscription the reader unsubscribed from', async () => {
    const reader = await createReader(READER_ADDRESS);
    await subscribe(reader.id, { domain: 'morningbrew.com', slug: 'morningbrew-com' });
    const bornSender = await prisma.newsletterSender.create({
      data: {
        fromEmail: 'crew@morningbrew.com',
        fromName: 'Morning Brew',
        domain: 'morningbrew.com',
      },
    });
    const born = await prisma.subscription.create({
      data: { userId: reader.id, senderId: bornSender.id, status: 'UNSUBSCRIBED' },
    });

    const raw = await storeRaw(editionFrom('crew@morningbrew.com', READER_ADDRESS));
    await processRawInboundEmail(deps, raw.id);

    const after = await prisma.subscription.findUniqueOrThrow({ where: { id: born.id } });
    // The fill may record what the row is; it may never overturn the reader.
    expect(after.status).toBe('UNSUBSCRIBED');
  });

  // ── A shared sending platform ────────────────────────────────────────────
  describe('two publications on one platform', () => {
    /** Real Substack shape: `<name>@substack.com` + a List-ID naming the publication. */
    function substackEdition(publicationHost, recipient) {
      return {
        MessageID: `msg-${Math.random().toString(36).slice(2)}`,
        From: `Publication <${publicationHost.split('.')[0]}@substack.com>`,
        FromName: 'Publication',
        To: recipient,
        OriginalRecipient: recipient,
        Subject: 'This week',
        TextBody: 'A long essay about the shape of the industry, at readable length.',
        HtmlBody: '<p>A long essay about the shape of the industry.</p>',
        Date: '2026-09-04T09:00:00.000Z',
        Headers: [
          { Name: 'List-Unsubscribe', Value: '<https://substack.com/unsub>' },
          { Name: 'List-ID', Value: `Publication <${publicationHost}>` },
          { Name: 'Precedence', Value: 'bulk' },
        ],
      };
    }

    it('attributes each publication to its own subscription', async () => {
      const reader = await createReader(READER_ADDRESS);
      const alpha = await subscribe(reader.id, { domain: 'alpha.substack.com', slug: 'alpha' });
      const beta = await subscribe(reader.id, { domain: 'beta.substack.com', slug: 'beta' });

      const rawA = await storeRaw(substackEdition('alpha.substack.com', READER_ADDRESS));
      const resA = await processRawInboundEmail(deps, rawA.id);
      expect(resA.mode).toBe('sender-binding');
      expect(
        (await prisma.rawInboundEmail.findUniqueOrThrow({ where: { id: rawA.id } })).subscriptionId,
      ).toBe(alpha.id);

      const rawB = await storeRaw(substackEdition('beta.substack.com', READER_ADDRESS));
      const resB = await processRawInboundEmail(deps, rawB.id);
      expect(resB.mode).toBe('sender-binding');
      expect(
        (await prisma.rawInboundEmail.findUniqueOrThrow({ where: { id: rawB.id } })).subscriptionId,
      ).toBe(beta.id);
    });

    it('still refuses when the platform sends no List-ID', async () => {
      const reader = await createReader(READER_ADDRESS);
      await subscribe(reader.id, { domain: 'alpha.substack.com', slug: 'alpha' });
      await subscribe(reader.id, { domain: 'beta.substack.com', slug: 'beta' });

      const payload = substackEdition('alpha.substack.com', READER_ADDRESS);
      payload.Headers = payload.Headers.filter((h) => h.Name !== 'List-ID');
      const raw = await storeRaw(payload);
      const result = await processRawInboundEmail(deps, raw.id);

      // Nothing distinguishes the two, so refusing is right: a wrong bind files
      // one publication's edition under another.
      expect(result.mode).toBe('master');
    });

    it('does not let a forged List-ID reach a publication off the sending domain', async () => {
      const reader = await createReader(READER_ADDRESS);
      const alpha = await subscribe(reader.id, { domain: 'alpha.substack.com', slug: 'alpha' });

      const payload = substackEdition('alpha.substack.com', READER_ADDRESS);
      payload.From = 'Someone <news@unrelated-domain.test>';
      const raw = await storeRaw(payload);
      const result = await processRawInboundEmail(deps, raw.id);

      expect(result.mode).toBe('master');
      const rawAfter = await prisma.rawInboundEmail.findUniqueOrThrow({ where: { id: raw.id } });
      expect(rawAfter.subscriptionId).toBeNull();
      expect(rawAfter.subscriptionId).not.toBe(alpha.id);
    });
  });

  // ── The alias still wins ─────────────────────────────────────────────────
  it('leaves alias routing in front', async () => {
    const reader = await createReader(READER_ADDRESS);
    const alias = 'u-bind0001+morningbrew-com@in.nevarroapp.com';
    await subscribe(reader.id, { domain: 'morningbrew.com', slug: 'morningbrew-com' });

    const raw = await storeRaw(editionFrom('crew@morningbrew.com', alias));
    const result = await processRawInboundEmail(deps, raw.id);

    expect(result.mode).toBe('alias');
  });

  // ── A confirmation on the bare address is now readable ───────────────────
  it('routes a bare-address confirmation to the subscription instead of discarding it', async () => {
    const reader = await createReader(READER_ADDRESS);
    const subscription = await subscribe(reader.id, {
      domain: 'morningbrew.com',
      slug: 'morningbrew-com',
    });

    // Transactional: no list headers, one action link. Scores below the
    // newsletter threshold, which is correct — and before the binding meant it
    // was dropped without the confirmation reader ever seeing it.
    const raw = await storeRaw({
      MessageID: `msg-${Math.random().toString(36).slice(2)}`,
      From: 'Morning Brew <crew@morningbrew.com>',
      FromName: 'Morning Brew',
      To: READER_ADDRESS,
      OriginalRecipient: READER_ADDRESS,
      Subject: 'Confirm your subscription',
      TextBody: 'Please confirm your email address.',
      HtmlBody: '<p>Please confirm your email address.</p>',
      Date: '2026-09-03T09:54:01.000Z',
      Headers: [],
    });
    await processRawInboundEmail(deps, raw.id);

    const rawAfter = await prisma.rawInboundEmail.findUniqueOrThrow({ where: { id: raw.id } });
    expect(rawAfter.subscriptionId).toBe(subscription.id);
  });
});
