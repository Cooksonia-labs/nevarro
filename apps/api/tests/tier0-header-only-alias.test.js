import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { createFakeSigner } from './helpers/test-server.js';
import { processRawInboundEmail } from '../src/workers/email-ingestion-worker.js';

/**
 * Tier 0 and Tier 0.75 disagree about the `To:` header, and Tier 0 runs first.
 *
 * `resolveSenderBinding` (Tier 0.75) refuses a recipient that came from a
 * header rather than the envelope, and its comment says exactly why:
 *
 *   > A `To:` header match would let anyone who learned a reader's inbound
 *   > address mail `To: u-victim@…` from a domain they control, pass DMARC for
 *   > free, and have their message filed as that reader's subscription content.
 *
 * `resolveIngestAlias` (Tier 0) does that thing:
 *
 *   const candidates = [parsed.envelopeRecipient, ...parsed.toAddresses]
 *   … findFirst({ where: { ingestAddress: { in: candidates } } })
 *
 * and on a hit `processAliasedDelivery` stores the edition with
 * `deliveredToUserId: aliased.userId` **unconditionally** — `suspect` gates the
 * subscription promotion below it, not the storage.
 *
 * The prerequisite is the victim's *per-subscription* alias
 * (`u-XXXX+slug@…`), not their bare account address. That alias is deliberately
 * shown to its owner and handed to publishers at signup (CLAUDE.md, PR #437),
 * so every publisher a reader has subscribed through holds one.
 *
 * The existing header-only test in `email-ingestion-sender-binding.test.js`
 * uses the **bare** address, which no `Subscription.ingestAddress` equals — so
 * it exercises Tier 0.75's refusal and never reaches Tier 0's acceptance.
 */

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

const VICTIM_ADDRESS = 'u-tier0victim@in.nevarroapp.com';
const VICTIM_ALIAS = 'u-tier0victim+morningbrew-com@in.nevarroapp.com';
const ATTACKER_ADDRESS = 'u-tier0attacker@in.nevarroapp.com';

describe('Tier 0 — a forged To: header naming a victim alias', () => {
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

  /** The shape the one-click tap leaves behind, including the minted alias. */
  async function subscribe(userId, { domain, slug, alias }) {
    const sender = await prisma.newsletterSender.create({
      data: { fromEmail: `feed+${slug}@discovered.flimsi.local`, fromName: slug, domain },
    });
    const source = await prisma.newsletterSource.create({
      data: { domain, name: slug, senderId: sender.id },
    });
    return prisma.subscription.create({
      data: {
        userId,
        senderId: sender.id,
        sourceId: source.id,
        status: 'ACTIVE',
        provisionState: 'PENDING',
        provisionUpdatedAt: new Date(),
        subscribeState: 'VERIFYING',
        ingestAddress: alias,
      },
      select: { id: true, senderId: true },
    });
  }

  const storeRaw = (payload) =>
    prisma.rawInboundEmail.create({
      data: { receivedAt: new Date(), rawPayload: payload, processedAt: null, authVerdict: 'pass' },
    });

  /**
   * Mail the attacker sends from a domain they own. `authVerdict: 'pass'` is
   * honest here — it really is their domain, aligned and signed. Nothing about
   * sender authentication stands in the way of this shape.
   */
  const forged = (over) => ({
    MessageID: `msg-${Math.random().toString(36).slice(2)}`,
    From: 'Morning Brew <crew@attacker-owned.example>',
    FromName: 'Morning Brew',
    Subject: '☕️ Fanciful food',
    // Newsletter-shaped on purpose. A thin body is classified as not-a-
    // newsletter and never reaches storage, which made an earlier version of
    // this file report attribution without delivery — and made the control
    // fail, which is how it was caught.
    TextBody:
      'ATTACKER-PAYLOAD-MARKER. The daily business newsletter, at readable length, with real editorial content.',
    HtmlBody:
      '<p>ATTACKER-PAYLOAD-MARKER. The daily business newsletter, at readable length, with real editorial.</p>',
    Date: new Date().toISOString(),
    Headers: [
      { Name: 'List-Unsubscribe', Value: '<https://link.attacker-owned.example/oc/abc>' },
      { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' },
      { Name: 'Precedence', Value: 'bulk' },
    ],
    ...over,
  });

  it("does not file a forged To: header as the victim's subscription content", async () => {
    const victim = await createReader(VICTIM_ADDRESS);
    const sub = await subscribe(victim.id, {
      domain: 'morningbrew.com',
      slug: 'morningbrew-com',
      alias: VICTIM_ALIAS,
    });
    await createReader(ATTACKER_ADDRESS);

    // Envelope: the attacker's own address, which is where the MTA really
    // delivered. `To:` header: the victim's per-subscription alias. Anyone can
    // write a `To:` header.
    const raw = await storeRaw(forged({ To: VICTIM_ALIAS, OriginalRecipient: ATTACKER_ADDRESS }));
    await processRawInboundEmail(deps, raw.id);

    // Delivery asserted first: it is the impactful half, and asserting
    // attribution first hid it behind an early failure.
    const deliveredToVictim = await prisma.newsletterIssue.findMany({
      where: { deliveredToUserId: victim.id },
    });
    expect(deliveredToVictim.map((i) => i.snippet ?? i.subject).join(' ')).not.toContain(
      'ATTACKER-PAYLOAD-MARKER',
    );
    expect(deliveredToVictim).toHaveLength(0);

    const rawAfter = await prisma.rawInboundEmail.findUniqueOrThrow({ where: { id: raw.id } });
    expect(rawAfter.subscriptionId).not.toBe(sub.id);
  });

  /**
   * The control. Tier 0 exists to route a genuine aliased delivery, and it must
   * keep doing so — otherwise "refuse everything" would pass the test above.
   */
  it('still routes a genuine delivery addressed to the alias in the envelope', async () => {
    const victim = await createReader(VICTIM_ADDRESS);
    const sub = await subscribe(victim.id, {
      domain: 'morningbrew.com',
      slug: 'morningbrew-com',
      alias: VICTIM_ALIAS,
    });

    const raw = await storeRaw(
      forged({
        From: 'Morning Brew <crew@morningbrew.com>',
        To: VICTIM_ALIAS,
        OriginalRecipient: VICTIM_ALIAS,
      }),
    );
    await processRawInboundEmail(deps, raw.id);

    const rawAfter = await prisma.rawInboundEmail.findUniqueOrThrow({ where: { id: raw.id } });
    expect(rawAfter.subscriptionId).toBe(sub.id);

    const deliveredToVictim = await prisma.newsletterIssue.findMany({
      where: { deliveredToUserId: victim.id },
    });
    expect(deliveredToVictim).toHaveLength(1);
  });
});
