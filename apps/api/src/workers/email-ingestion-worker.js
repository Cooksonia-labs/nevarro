import { Worker } from 'bullmq';
import { parsePostmarkInbound } from '../services/email/mime-parser.js';
import { detectNewsletter } from '../services/email/newsletter-detector.js';
import { sanitizeEmailHtml } from '../services/email/content-sanitizer.js';
import { upsertSender, upsertSenderAndSubscription } from '../services/email/sender-service.js';
import { storeEmailIssue } from '../services/email/storage-service.js';
import { resolveAccountFromRecipient } from '../services/accounts/resolve-account.js';
import { attemptAutoConfirmation } from '../services/subscriptions/confirm-signup.js';
import {
  BINDING_REASON_PREFIX,
  bindingReason,
  chooseSenderBinding,
  parseBoundHost,
} from '../services/email/sender-binding.js';
import { EMAIL_INGESTION_QUEUE } from './queues.js';
import {
  PROBE_CLASSIFICATION,
  hasProbeRecipient,
  probeSlug,
} from '../services/signup/probe-address.js';

/**
 * @typedef {object} IngestionDeps
 * @property {import('@prisma/client').PrismaClient} prisma
 * @property {import('../services/r2.js').SignedUrlSigner} signer
 * @property {{ info: Function, warn: Function, error: Function }} logger
 * @property {string} [proxyBase]  absolute base URL for /proxy/image rewrites
 * @property {'forwarding' | 'master'} [ingestMode]
 *   Inbound routing model (defaults to 'master', matching `config.INGEST_MODE`).
 *   In 'master' mode the
 *   per-user address lookup is skipped: editions are routed by sender only and
 *   stored as one global issue, with no subscription created.
 * @property {(userId: string, issueId: string) => void | Promise<void>} [onIssueCreated]
 *   Fired after a new edition lands in a user's inbox (and isn't auto-archived),
 *   so a browser push can wake them. Best-effort — must never fail ingestion.
 *   In 'master' mode it fires once per active subscriber of the sender (fan-out),
 *   only for a newly-created edition.
 * @property {typeof fetch} [fetchImpl]
 *   Injected only so the confirmation loop's outbound fetch can be driven in
 *   tests. Ingestion itself makes no outbound requests.
 * @property {(host: string) => Promise<Array<{ address: string, family: number }>>} [dnsLookup]
 *   Injected resolver for the same reason — `net-guard` resolves every redirect
 *   hop, so a test must be able to answer those lookups deterministically.
 * @property {(issueId: string) => void | Promise<void>} [onIssueStored]
 *   Fired **once per newly-created edition**, regardless of how many people
 *   receive it. `onIssueCreated` is per-recipient and fires N times per edition
 *   under master-mode fan-out, which is wrong for anything whose cost scales
 *   with the work rather than the audience (AI enrichment, indexing).
 *   Best-effort — must never fail ingestion.
 */

/**
 * @param {string} text
 * @returns {string}
 */
function escapeHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Paged so a sender with a very large subscriber base never loads every row at
// once; cursor pagination on the (unique) subscription id keeps it stable.
const FANOUT_PAGE_SIZE = 500;

/**
 * Fan the new-edition signal out to every active subscriber of a sender. This
 * is the master-mode "silently forwarded" moment: one edition arrives at the
 * shared ingest address, is stored once as a global issue, and the signal is
 * pushed to everyone subscribed to that sender. Best-effort end to end — a
 * failing push, or even a paging/query error, must never fail ingestion (the
 * edition is already stored; the fan-out is a signal on top).
 *
 * @param {Pick<IngestionDeps, 'prisma' | 'logger' | 'onIssueCreated'>} deps
 * @param {string} senderId
 * @param {string} issueId
 * @returns {Promise<number>} count of subscribers the push was dispatched for
 */
export async function fanOutNewEdition(deps, senderId, issueId) {
  const { prisma, logger, onIssueCreated } = deps;
  if (!onIssueCreated) return 0;

  // A personalized copy belongs to one reader and must never be announced to the
  // sender's whole audience. This is not hypothetical: `unsubscribeUserFromSource`
  // releases the ingest alias, so a straggler edition arriving afterwards no
  // longer matches Tier 0 and falls through to master mode — straight into this
  // fan-out. Same if the publisher ever mails anything but the exact alias.
  // Notify only its recipient. F-1 in SECURITY-REVIEW.md.
  const edition = await prisma.newsletterIssue.findUnique({
    where: { id: issueId },
    select: { deliveredToUserId: true },
  });
  if (edition?.deliveredToUserId) {
    const recipient = await prisma.subscription.findFirst({
      where: { senderId, status: 'ACTIVE', userId: edition.deliveredToUserId },
      select: { userId: true },
    });
    if (!recipient) return 0;
    try {
      await onIssueCreated(recipient.userId, issueId);
      return 1;
    } catch {
      return 0;
    }
  }

  let notified = 0;
  try {
    /** @type {string | undefined} */
    let cursor;
    for (;;) {
      const page = await prisma.subscription.findMany({
        where: { senderId, status: 'ACTIVE' },
        select: { id: true, userId: true },
        orderBy: { id: 'asc' },
        take: FANOUT_PAGE_SIZE,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      });
      if (page.length === 0) break;
      for (const sub of page) {
        try {
          await onIssueCreated(sub.userId, issueId);
          notified += 1;
        } catch {
          // best-effort notification; one bad push never stops the fan-out
        }
      }
      if (page.length < FANOUT_PAGE_SIZE) break;
      cursor = page[page.length - 1].id;
    }
  } catch (err) {
    logger.warn(
      { senderId, issueId, err: err instanceof Error ? err.message : String(err) },
      'edition fan-out failed',
    );
  }
  return notified;
}

/**
 * Find the subscription a message was addressed to, if any.
 *
 * The envelope recipient comes first: ESPs rewrite `To:` routinely and list mail
 * addresses the list, so the header is a hint while RCPT TO is the fact.
 *
 * **The `To:`/`Cc:` fallback only applies when the provider supplied no
 * envelope at all.** It used to apply always, which made this tier accept
 * exactly the shape its sibling `resolveSenderBinding` refuses as
 * `header_only_recipient` — and that function's comment already spelled out
 * why: "a `To:` header match would let anyone who learned a reader's inbound
 * address mail `To: u-victim@…` from a domain they control, pass DMARC for
 * free, and have their message filed as that reader's subscription content."
 *
 * That is precisely what happened, and this tier runs *first*. Demonstrated in
 * `tests/tier0-header-only-alias.test.js`: mail from an attacker-owned domain,
 * envelope pointing at the attacker's own address, `To:` naming the victim's
 * per-subscription alias, was stored as a `NewsletterIssue` with
 * `deliveredToUserId` set to the victim and attributed to their subscription.
 * `suspect` does not help — the sender authenticates honestly for their own
 * domain — and it gates the promotion below, not the storage.
 *
 * The alias is not a secret: it is shown to its owner and handed to publishers
 * at signup by design, so every publisher a reader has subscribed through
 * holds one. F-26 in SECURITY-REVIEW.md.
 *
 * Keeping the fallback for the genuinely-envelope-less case preserves the
 * behaviour it was added for. A real attacker's message always has an envelope
 * — their own — so it no longer reaches the header path.
 *
 * Returns null for the overwhelmingly common case of mail with no alias, which
 * then falls through to the existing forwarding/master paths untouched.
 *
 * @param {import('@prisma/client').PrismaClient} prisma
 * @param {import('../services/email/mime-parser.js').ParsedEmail} parsed
 */
async function resolveIngestAlias(prisma, parsed) {
  const candidates = parsed.envelopeRecipient
    ? [parsed.envelopeRecipient]
    : parsed.toAddresses.filter(Boolean);
  if (candidates.length === 0) return null;

  return prisma.subscription.findFirst({
    where: { ingestAddress: { in: candidates, mode: 'insensitive' } },
    select: {
      id: true,
      userId: true,
      senderId: true,
      sourceId: true,
      status: true,
      provisionState: true,
      lastIssueAt: true,
      // The confirmation loop's gates: how long ago the reader asked for this
      // signup, and which publisher a confirmation link is allowed to lead to.
      // `source` is the catalog row (nullable — an ingestion-born subscription
      // has none), `sender` is who actually mails; either can supply the domain.
      provisionUpdatedAt: true,
      // Where the publisher relationship is. Gate 1 of `detectConfirmation`
      // reads this, NOT provisionState — see the comment on `PendingSignup`.
      subscribeState: true,
      source: { select: { domain: true, platform: true } },
      sender: { select: { domain: true } },
    },
  });
}

/** Everything `processAliasedDelivery` reads off a subscription. */
const DELIVERY_TARGET_SELECT = {
  id: true,
  userId: true,
  senderId: true,
  sourceId: true,
  status: true,
  provisionState: true,
  lastIssueAt: true,
  provisionUpdatedAt: true,
  subscribeState: true,
  // Proof our own signup ran for this subscription — see `chooseSenderBinding`.
  ingestAddress: true,
  source: { select: { domain: true, platform: true } },
  sender: { select: { domain: true } },
};

/**
 * Tier 0.75: find the subscription a **bare-address** delivery belongs to, by
 * the sending domain.
 *
 * Only reached when Tier 0 missed, which is what happens for the publishers
 * that reject plus-addressing — so the copy is genuinely addressed to one
 * reader, but carries no alias to say which of their subscriptions it is for.
 *
 * Every gate and its refusal reason lives in `services/email/sender-binding.ts`;
 * this function is the I/O around it. Nothing here decides — it resolves the
 * reader, loads their subscriptions, asks, and writes the audit row.
 *
 * @param {IngestionDeps} deps
 * @param {{ parsed: any, resolvedAccount: import('../services/accounts/resolve-account.js').ResolvedAccount | null, suspect: boolean }} input
 */
async function resolveSenderBinding(deps, { parsed, resolvedAccount, suspect }) {
  const { prisma, logger } = deps;

  /** @param {string} reason */
  const refuse = (reason) => {
    logger.info(
      { fromEmail: parsed.fromEmail, envelope: parsed.envelopeRecipient, reason },
      'sender binding refused',
    );
    return null;
  };

  if (!resolvedAccount) return refuse('no_recipient_account');
  // The envelope is the address the receiving MTA actually delivered to. A
  // `To:` header match would let anyone who learned a reader's inbound address
  // mail `To: u-victim@…` from a domain they control, pass DMARC for free, and
  // have their message filed as that reader's subscription content.
  if (!resolvedAccount.viaEnvelope) return refuse('header_only_recipient');
  // Suspect mail may attribute a delivery; it may never create trust.
  if (suspect) return refuse('suspect_auth');

  const rows = await prisma.subscription.findMany({
    where: { userId: resolvedAccount.userId },
    select: DELIVERY_TARGET_SELECT,
  });

  // Which of these has been bound to a sending host before. One query for the
  // whole candidate set rather than one per candidate, and index-served:
  // `SubscriptionEvent` carries `@@index([subscriptionId, at])`, which leads on
  // `subscription_id`, so the `in` is the indexed predicate and the reason
  // prefix is a filter on top of it.
  //
  // `startsWith` narrows to binding rows; the host itself is then read by
  // `parseBoundHost`, which compares the `host=` field exactly. A `contains`
  // on the host here would let `notmorningbrew.com` match a stored
  // `morningbrew.com` binding.
  const priorHostsBySubscription = new Map();
  if (rows.length > 0) {
    const events = await prisma.subscriptionEvent.findMany({
      where: {
        subscriptionId: { in: rows.map((row) => row.id) },
        reason: { startsWith: BINDING_REASON_PREFIX },
      },
      select: { subscriptionId: true, reason: true },
    });
    for (const event of events) {
      const host = parseBoundHost(event.reason);
      if (!host) continue;
      const hosts = priorHostsBySubscription.get(event.subscriptionId) ?? [];
      hosts.push(host);
      priorHostsBySubscription.set(event.subscriptionId, hosts);
    }
  }

  const candidates = rows.map((row) => ({
    ...row,
    priorBoundHosts: priorHostsBySubscription.get(row.id) ?? [],
  }));

  const verdict = chooseSenderBinding(
    parsed.fromEmail,
    candidates,
    parsed.headers.get('list-id') ?? null,
  );
  if (!verdict.bound) return refuse(verdict.reason);

  // The binding is recorded before it is acted on, and with the evidence that
  // justified it, so a wrong bind is auditable rather than invisible. Same
  // from/to state on purpose: this attributes a delivery, it does not move the
  // machine — `processAliasedDelivery` does that next, on its own terms.
  //
  // Best-effort, like every other side effect in ingestion: a reader's edition
  // must not go missing because an audit insert failed. A binding that happened
  // without its row is a gap in the trail; a delivery that never happened is a
  // gap in the product.
  try {
    await prisma.subscriptionEvent.create({
      data: {
        subscriptionId: verdict.subscription.id,
        fromState: verdict.subscription.subscribeState,
        toState: verdict.subscription.subscribeState,
        reason: bindingReason(verdict.evidence),
      },
    });
  } catch (err) {
    logger.warn(
      {
        subscriptionId: verdict.subscription.id,
        err: err instanceof Error ? err.message : String(err),
      },
      'sender binding audit row failed — binding proceeds',
    );
  }

  logger.info(
    {
      subscriptionId: verdict.subscription.id,
      userId: verdict.subscription.userId,
      ...verdict.evidence,
    },
    'sender binding accepted',
  );
  return verdict.subscription;
}

/**
 * Ingest a message that arrived on a per-source alias.
 *
 * The alias tells us exactly whose subscription this is, so there's no guessing:
 * store the edition (globally, deduped on content hash, so two users aliased to
 * the same publication converge on one row), attribute the raw payload, and
 * notify that one subscriber.
 *
 * This is also where a subscription earns ACTIVE. A delivered edition is the
 * only real proof that a signup worked — not a click on "Continue", not a
 * publisher's 200 response.
 *
 * @param {IngestionDeps} deps
 * @param {{ raw: any, parsed: any, aliased: any, suspect: boolean, mode?: 'alias' | 'sender-binding' }} input
 */
async function processAliasedDelivery(deps, { raw, parsed, aliased, suspect, mode = 'alias' }) {
  const { prisma, signer, logger } = deps;

  const detection = detectNewsletter(parsed);
  logger.info(
    {
      rawInboundEmailId: raw.id,
      subscriptionId: aliased.id,
      userId: aliased.userId,
      fromEmail: parsed.fromEmail,
      score: detection.score,
      classification: detection.classification,
      signals: detection.signals,
    },
    'newsletter detection decision (alias)',
  );

  // A double opt-in confirmation is *supposed* to look like ordinary
  // transactional mail: no List-Unsubscribe, no List-Id, one link — so it
  // scores below the newsletter threshold and, until this call existed, was
  // dropped. That is why a signup the publisher had already confirmed stayed at
  // VERIFICATION_REQUIRED forever: the confirmation reached our own pipeline
  // and we discarded it.
  //
  // **Runs on every delivery, whatever the score.** It used to sit inside the
  // `!== 'newsletter'` branch, which made the confirmation loop depend on a
  // heuristic that was never designed to carry it: a publisher whose
  // confirmation happens to score 50 — an ESP domain plus `Precedence: bulk`
  // gets there on its own — would have its confirmation filed as an edition and
  // never read. Measured: a Buttondown confirmation reminder scores 60.
  //
  // Safe to call unconditionally because `detectConfirmation` was built for it.
  // Its own gates refuse an ordinary edition — `no_confirmation_language` and
  // `too_many_links` — and its comment says the rule "never follow links in an
  // ordinary edition" should be enforced there rather than implied by call
  // order. This makes that true.
  //
  // Best-effort, like every other side effect here. The reader's edition
  // history must never fail to record because a publisher's link was slow.
  let confirmation = null;
  try {
    confirmation = await attemptAutoConfirmation(
      {
        prisma,
        logger,
        ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
        ...(deps.dnsLookup ? { lookup: deps.dnsLookup } : {}),
      },
      {
        subscriptionId: aliased.id,
        message: {
          subject: parsed.subject ?? '',
          textBody: parsed.textBody ?? '',
          htmlBody: parsed.htmlBody ?? '',
        },
        pending: {
          subscribeState: aliased.subscribeState ?? null,
          provisionState: aliased.provisionState,
          provisionUpdatedAt: aliased.provisionUpdatedAt ?? null,
          // The catalog row when we have one, else who actually mails us.
          expectedDomain: aliased.source?.domain ?? aliased.sender?.domain ?? null,
          platform: aliased.source?.platform ?? null,
        },
        suspect,
      },
    );
  } catch (err) {
    logger.warn(
      { subscriptionId: aliased.id, err: err instanceof Error ? err.message : String(err) },
      'auto-confirmation threw — ingestion continues',
    );
  }

  if (detection.classification !== 'newsletter') {
    await prisma.rawInboundEmail.update({
      where: { id: raw.id },
      data: {
        processedAt: new Date(),
        classification: detection.classification,
        detectionScore: detection.score,
        detectionSignals: detection.signals,
        subscriptionId: aliased.id,
      },
    });
    return {
      outcome: detection.classification,
      ...(confirmation ? { confirmation: confirmation.outcome } : {}),
    };
  }

  const html = parsed.htmlBody || `<pre>${escapeHtml(parsed.textBody)}</pre>`;
  const sanitized = sanitizeEmailHtml(html, { proxyBase: deps.proxyBase ?? '' });

  const sender = await upsertSender({ prisma }, parsed);
  // Addressed to ONE reader. The publisher mailed this to `aliased.userId`'s
  // own `u-XXXX+slug@` address, so the copy carries their name, their referral
  // code and their unique List-Unsubscribe / manage-preferences link — for many
  // ESPs, possession of that link is authority to change their subscription
  // with the publisher.
  //
  // Marking the recipient is what stops it being readable by everyone else
  // subscribed to the same publication. Authorization is otherwise "do you hold
  // a subscription to this sender", and anyone may subscribe to any sender by
  // id, so without this the boundary is self-service. F-1 in SECURITY-REVIEW.md.
  const { issue, created } = await storeEmailIssue(
    { prisma, signer },
    { senderId: sender.id, parsed, sanitized, deliveredToUserId: aliased.userId },
  );

  await prisma.rawInboundEmail.update({
    where: { id: raw.id },
    data: {
      processedAt: new Date(),
      classification: 'newsletter',
      detectionScore: detection.score,
      detectionSignals: detection.signals,
      subscriptionId: aliased.id,
    },
  });

  // First real delivery is what proves the subscription works — promote it.
  // Never from suspect mail: that would let a forged message mark a subscription
  // healthy and mask a signup that in fact never completed.
  let promoted = false;
  if (
    !suspect &&
    (aliased.provisionState === 'PENDING' || aliased.provisionState === 'VERIFICATION_REQUIRED')
  ) {
    await prisma.subscription.update({
      where: { id: aliased.id },
      data: {
        provisionState: 'ACTIVE',
        provisionDetail: 'The first edition arrived — this subscription is live.',
        provisionUpdatedAt: new Date(),
      },
    });
    promoted = true;
  }

  // Carry this reader on the sender the publisher actually mails from, which the
  // catalog rarely knows up front.
  //
  // **Added, not moved.** This used to `update` the aliased row's `senderId`,
  // which silently emptied the reader's inbox: a domain-form subscribe binds to
  // the synthetic `feed+<slug>@discovered…` sender and the RSS back catalogue
  // hangs off *that* row, so re-pointing the one subscription took eight
  // readable editions away in exchange for the one that just arrived. Measured
  // on a real database: inbox 8 -> 1.
  //
  // A second row keeps both reachable — the feed editions under the discovery
  // sender, the mailed ones under the real sender — and leaves the alias on the
  // original row so Tier 0 keeps resolving to it.
  //
  // The reconciliation key is the **alias**, which is `@unique` on Subscription
  // and names exactly one subscription belonging to exactly one user. It is
  // never generalised to a domain: `upsertSender` sets `domain` from the `From:`
  // address, so every Substack publication shares `substack.com`, and any rule
  // keyed on that would collapse the platform onto one sender and deliver the
  // wrong newsletters to the wrong readers. Because this link is per-user, a
  // mistake here cannot cross readers either.
  if (aliased.senderId !== sender.id) {
    await prisma.subscription.upsert({
      where: { userId_senderId: { userId: aliased.userId, senderId: sender.id } },
      create: {
        userId: aliased.userId,
        senderId: sender.id,
        status: 'ACTIVE',
        lastIssueAt: parsed.date,
        // Same publication, so the two rows agree on what they belong to.
        // Nullable on purpose — an ingestion-born subscription has no catalog
        // entry — so this only carries across when the alias row had one.
        ...(aliased.sourceId ? { sourceId: aliased.sourceId } : {}),
        // Observed, not assumed: the publisher mailed this reader directly.
        deliverySource: 'PUBLISHER',
        deliverySourceInferred: false,
      },
      // Deliberately empty. An existing row may be UNSUBSCRIBED — the reader
      // said no, and a publisher who kept mailing does not get to overturn it.
      // Publication facts are filled separately below, where the nulls can be
      // put in the `where` instead of the payload.
      update: {},
    });
    await fillPublicationFacts(prisma, {
      userId: aliased.userId,
      senderId: sender.id,
      sourceId: aliased.sourceId,
      now: new Date(),
    });
  }

  // Only advance `lastIssueAt`, so a provider redelivering an old message can't
  // drag the subscription's freshness backwards.
  //
  // `parsed.date` rather than the stored row: `storeEmailIssue` selects only
  // `{ id }`, so reading `issue.receivedAt` yields undefined — which Prisma
  // treats as "leave unchanged", silently never setting the field at all. It's
  // the same value either way (that date is what `receivedAt` is written from).
  const editionDate = parsed.date;
  if (!aliased.lastIssueAt || aliased.lastIssueAt < editionDate) {
    await prisma.subscription.update({
      where: { id: aliased.id },
      data: { lastIssueAt: editionDate },
    });
  }

  if (created && deps.onIssueStored) {
    try {
      await deps.onIssueStored(issue.id);
    } catch {
      // best-effort; per-edition work must never fail ingestion
    }
  }

  // Notify only on a genuinely new edition, so a duplicate delivery is silent.
  if (created && aliased.status === 'ACTIVE' && deps.onIssueCreated) {
    try {
      await deps.onIssueCreated(aliased.userId, issue.id);
    } catch {
      // best-effort notification; never fail ingestion
    }
  }

  logger.info(
    {
      rawInboundEmailId: raw.id,
      issueId: issue.id,
      created,
      promoted,
      subscriptionId: aliased.id,
      mode,
    },
    `inbound email ingested (${mode})`,
  );

  return { outcome: 'stored', issueId: issue.id, created, promoted, mode };
}

/**
 * Fill the publication facts onto a subscription row that is missing them,
 * without touching anything already set.
 *
 * `upsert`'s `update` arm is deliberately empty on both call sites, because an
 * `UNSUBSCRIBED` row must stay unsubscribed — a publisher who keeps mailing does
 * not get to overturn the reader. That is the *only* thing the empty arm was
 * defending, and it cost more than it was meant to: a row minted earlier by the
 * master path carries no `sourceId` and no `deliverySource`, the create arm can
 * never run again once it exists, so those fields stayed empty forever.
 *
 * `supersededSendersFor` needs exactly those fields to know the publisher now
 * mails this reader. Without them the RSS copy of the publication is never
 * suppressed, and the reader sees every edition twice. Measured on production:
 * Morning Brew, 48 feed excerpts (50-96s each) alongside the real 564s edition.
 *
 * A guarded `updateMany` rather than a conditional `update`, because Prisma has
 * no set-if-null: the `where` carries the nulls, so a row that already knows
 * these things is not rewritten, and `status` is still never in the payload.
 *
 * @param {import('@prisma/client').PrismaClient} prisma
 * @param {{ userId: string, senderId: string, sourceId?: string | null, now: Date }} input
 */
async function fillPublicationFacts(prisma, { userId, senderId, sourceId, now }) {
  await prisma.subscription.updateMany({
    where: { userId, senderId, deliverySource: 'UNKNOWN' },
    data: {
      // Observed, not assumed: the publisher mailed this reader directly.
      deliverySource: 'PUBLISHER',
      deliverySourceInferred: false,
      // The supersession cutoff — the instant we recorded that this route is
      // live. Everything the feed delivered before it is back catalogue.
      provisionUpdatedAt: now,
    },
  });
  if (sourceId) {
    await prisma.subscription.updateMany({
      where: { userId, senderId, sourceId: null },
      data: { sourceId },
    });
  }
}

/**
 * Process one stored RawInboundEmail end to end:
 * route by Nevarro address -> parse -> classify -> sanitize -> store ->
 * link sender/subscription -> mark processed. Idempotent: an already
 * processed row (or a duplicate contentHash) is a no-op.
 *
 * Exported separately from the BullMQ wiring so tests can drive it
 * directly against a database without Redis.
 *
 * @param {IngestionDeps} deps
 * @param {string} rawInboundEmailId
 * @returns {Promise<{ outcome: string, issueId?: string, created?: boolean }>}
 */
export async function processRawInboundEmail(deps, rawInboundEmailId) {
  const { prisma, signer, logger } = deps;
  // Omitting the mode gets the shipped default. This used to fall back to
  // 'forwarding' while `config.INGEST_MODE` defaults to 'master', so every
  // caller that didn't pass one — which is every test, and everything except
  // `workers/index.ts` — silently exercised the path that isn't shipped.
  const configuredMasterMode = (deps.ingestMode ?? 'master') === 'master';

  const raw = await prisma.rawInboundEmail.findUnique({ where: { id: rawInboundEmailId } });
  if (!raw) return { outcome: 'missing' };
  if (raw.processedAt) return { outcome: 'already-processed' };

  const parsed = parsePostmarkInbound(/** @type {Record<string, unknown>} */ (raw.rawPayload));

  // An uploaded .eml is written entirely by the uploader — `From:` included —
  // so it must never take the master-mode path, which routes by *sender* and
  // stores ONE GLOBAL issue that then fans out to every subscriber of that
  // sender. Left in master mode, any registered user could upload a file
  // claiming `From: <a real publisher>` and have it delivered, with a push
  // notification, to that publication's entire readership.
  //
  // `authVerdict: 'suspect'` alone does NOT close this: in master mode
  // `suspect` gates only the resolved-account subscription upsert below —
  // `upsertSender`, `storeEmailIssue` and the fan-out all run regardless, and
  // attaching to an ALREADY-EXISTING real sender never needed minting rights
  // in the first place. Forcing the per-user path is what actually binds an
  // import to the uploader, which is what `routes/import-eml.ts` says it
  // intends when it rewrites the recipient.
  const imported =
    /** @type {Record<string, unknown>} */ (raw.rawPayload)?.NevarroImportedUpload === true;
  const masterMode = configuredMasterMode && !imported;

  // Mail that failed sender authentication never reaches a worker (the intake
  // marks it processed), but a `suspect` verdict does. Suspect mail is ingested
  // — a missing Authentication-Results header is usually a quirky forwarder,
  // not an attack — but it is never allowed to *create* trust: it can't promote
  // a subscription to active, and it can't mint a sender that doesn't exist.
  const suspect = raw.authVerdict === 'suspect';

  // A Nevarro-owned probe address. Intercepted HERE, before any routing, and
  // for the same reason the imported-.eml hazard above is: under master mode a
  // message that resolves to no account is NOT discarded — it becomes one
  // global issue keyed by sender and fans out to every subscriber of that
  // sender. A probe subscription's edition taking that path would be delivered
  // to real readers who never signed up for it, which is the redistribution the
  // architecture exists to prevent.
  //
  // Probe mail is evidence about a recipe, never content for a reader. It is
  // stored (so verification can read it) and marked processed, and it creates no
  // issue, resolves no account, and notifies nobody.
  if (hasProbeRecipient(parsed.envelopeRecipient, parsed.toAddresses)) {
    await prisma.rawInboundEmail.update({
      where: { id: rawInboundEmailId },
      data: {
        processedAt: new Date(),
        classification: PROBE_CLASSIFICATION,
        detectionSignals: ['probe-address'],
      },
    });
    logger.info(
      { rawInboundEmailId, slug: probeSlug(parsed.envelopeRecipient) },
      'inbound email: probe address, stored as recipe evidence and not ingested',
    );
    return { outcome: 'probe' };
  }

  // Tier 0: a per-source ingest alias. Beats both other paths when present,
  // because it identifies the exact subscription rather than inferring one.
  const aliased = await resolveIngestAlias(prisma, parsed);
  if (aliased) {
    return processAliasedDelivery(deps, { raw, parsed, aliased, suspect });
  }

  // Tier 0.5: the account that owns the recipient address. Where the alias
  // above identifies a subscription, this identifies a *reader* — it says who
  // the delivery was for without claiming which publication it belongs to.
  //
  // Runs in both modes, and in master mode a miss is the ordinary case: mail
  // arrives at the shared ingest address, which belongs to no account. So a
  // null here is silence, not an error.
  //
  // What it must NOT do is change the storage shape. Master mode stores one
  // global issue per edition and fans it out; `IssueInsight.issueId` is unique
  // precisely so AI cost scales with editions rather than with subscribers.
  // Resolution decides attribution only.
  const resolvedAccount = await resolveAccountFromRecipient(
    { prisma },
    { envelope: parsed.envelopeRecipient, headers: parsed.toAddresses },
  );

  // Tier 0.75: no alias, but the envelope names one reader and the sending
  // domain names one of their in-flight subscriptions. Publishers that reject
  // plus-addressing land here — the copy is still addressed to exactly one
  // person, so it must not take the master path, which stores one global
  // edition and fans it out to everyone subscribed to that sender.
  //
  // Deliberately reuses `processAliasedDelivery` rather than growing a fourth
  // storage shape. Once the subscription is known the two cases are the same
  // delivery: mark the recipient, attribute the raw row, promote on first
  // edition, and read a confirmation if that is what arrived.
  const bound = await resolveSenderBinding(deps, { parsed, resolvedAccount, suspect });
  if (bound) {
    return processAliasedDelivery(deps, {
      raw,
      parsed,
      aliased: bound,
      suspect,
      mode: 'sender-binding',
    });
  }

  // Forwarding mode routes by the recipient's own delivery address; master mode
  // has a single shared ingest address, so it routes by sender instead.
  /** @type {{ id: string } | null} */
  let user = null;
  if (!masterMode) {
    user = resolvedAccount ? { id: resolvedAccount.userId } : null;
    if (!user) {
      await prisma.rawInboundEmail.update({
        where: { id: rawInboundEmailId },
        data: {
          processedAt: new Date(),
          classification: 'discard',
          detectionScore: null,
          detectionSignals: ['no-matching-user'],
        },
      });
      logger.warn({ rawInboundEmailId, to: parsed.toAddresses }, 'inbound email: no matching user');
      return { outcome: 'no-user' };
    }
  }

  const detection = detectNewsletter(parsed);
  // Every detection decision is logged as structured JSON: score + signals.
  logger.info(
    {
      rawInboundEmailId,
      userId: user?.id ?? null,
      fromEmail: parsed.fromEmail,
      subject: parsed.subject,
      score: detection.score,
      classification: detection.classification,
      signals: detection.signals,
    },
    'newsletter detection decision',
  );

  // An upload is a user asserting "this is a newsletter I received", and it now
  // lands only in that user's own inbox — so their say-so is enough. The gate is
  // skipped for imports rather than tuned, because re-attributing the upload to
  // a per-user sender deliberately costs the `isKnownEspDomain` signal, which
  // would otherwise drop genuine imports below the threshold and make the
  // security fix look like a broken on-ramp.
  if (detection.classification !== 'newsletter' && !imported) {
    // unclassified rows are kept (raw payload + score) for a future review
    // surface; discards are kept for the 30-day retention window.
    await prisma.rawInboundEmail.update({
      where: { id: rawInboundEmailId },
      data: {
        processedAt: new Date(),
        classification: detection.classification,
        detectionScore: detection.score,
        detectionSignals: detection.signals,
      },
    });
    return { outcome: detection.classification };
  }

  const html = parsed.htmlBody || `<pre>${escapeHtml(parsed.textBody)}</pre>`;
  const sanitized = sanitizeEmailHtml(html, { proxyBase: deps.proxyBase ?? '' });

  // Master mode: route by sender only. Store the one global issue per edition
  // (storeEmailIssue dedupes on contentHash) and create no subscription — there
  // is no single recipient. A newly-created edition then fans the new-edition
  // signal out to every active subscriber; a duplicate delivery does not, so
  // subscribers aren't re-notified for the same edition.
  if (masterMode) {
    const sender = await upsertSender({ prisma }, parsed);
    const { issue, created } = await storeEmailIssue(
      { prisma, signer },
      { senderId: sender.id, parsed, sanitized },
    );

    // The recipient told us whose delivery this was, so make sure they are in
    // the fan-out set even if their subscription row is stale or missing.
    //
    // Creating the row requires an **envelope** match, not merely a resolved
    // account. `To:` is written by the sender, and under master mode the
    // envelope is the shared ingest address — which belongs to no account — so
    // header resolution is the only tier that ever fires there. Without this
    // gate, anyone who learned a reader's inbound address could mail
    // `To: u-victim@…` from a domain they control, pass DMARC (free, for your
    // own domain, so `suspect` is false), and have an ACTIVE subscription to
    // themselves written into that reader's account, with the edition and a
    // push notification to match. It also walked straight past
    // SUBSCRIBE_DAILY_LIMIT.
    //
    // A header match still attributes the delivery — `accountId` below, and the
    // reader's existing subscription still carries them into fan-out. It just
    // cannot mint trust that wasn't already there. Since the `update: {}` arm
    // was always a no-op, "don't create" means the whole write is skipped.
    //
    // An empty `update` on purpose: an UNSUBSCRIBED row is left alone. The user
    // said no, and a publisher who kept mailing anyway doesn't get to overturn
    // that. Still gated on `!suspect` as well, mirroring the alias path.
    if (resolvedAccount && resolvedAccount.viaEnvelope && !suspect) {
      await prisma.subscription.upsert({
        where: { userId_senderId: { userId: resolvedAccount.userId, senderId: sender.id } },
        create: {
          userId: resolvedAccount.userId,
          senderId: sender.id,
          status: 'ACTIVE',
          lastIssueAt: parsed.date,
        },
        update: {},
      });
      // No `sourceId` here: master routing knows the sender, not the
      // publication. `deliverySource` is still knowable and still worth
      // recording — this arm only runs on an **envelope** match, which is the
      // publisher mailing this reader at their own address.
      await fillPublicationFacts(prisma, {
        userId: resolvedAccount.userId,
        senderId: sender.id,
        sourceId: null,
        now: new Date(),
      });
    }

    await prisma.rawInboundEmail.update({
      where: { id: rawInboundEmailId },
      data: {
        processedAt: new Date(),
        classification: 'newsletter',
        detectionScore: detection.score,
        detectionSignals: detection.signals,
        accountId: resolvedAccount?.accountId ?? null,
      },
    });

    // Once per edition, before the per-recipient fan-out: this is the hook for
    // work whose cost scales with the edition rather than the audience.
    if (created && deps.onIssueStored) {
      try {
        await deps.onIssueStored(issue.id);
      } catch {
        // best-effort; must never fail ingestion
      }
    }

    const notified = created ? await fanOutNewEdition(deps, sender.id, issue.id) : 0;

    // An edition that reached nobody is the quietest failure in the pipeline.
    // Everything upstream succeeded — it was relayed, authenticated, parsed,
    // classified a newsletter and stored — so the only difference between this
    // and a healthy delivery is a `0` in the middle of an info line. Under
    // master ingestion it is also the *expected* shape for a sender nobody has
    // registered or subscribed to, which is exactly what happens when mail
    // arrives at the shared address from a publication we have never seen.
    //
    // Its own level and its own message, carrying the sender address, so it is
    // greppable and so `GET /admin/inbound` can list it after the logs roll.
    if (created && notified === 0) {
      logger.warn(
        {
          rawInboundEmailId,
          issueId: issue.id,
          senderId: sender.id,
          fromEmail: parsed.fromEmail,
          subject: parsed.subject,
        },
        'edition stored but reached nobody: no active subscribers for this sender',
      );
    }

    logger.info(
      {
        rawInboundEmailId,
        issueId: issue.id,
        created,
        senderId: sender.id,
        notified,
        mode: 'master',
        // "Why didn't my newsletter arrive" is answered by these three plus
        // the detection score, without reaching for a debugger.
        tier: resolvedAccount ? 'account' : 'sender',
        accountId: resolvedAccount?.accountId ?? null,
        viaRetiredAddress: resolvedAccount?.viaRetiredAddress ?? false,
      },
      'inbound email ingested (master)',
    );

    // `mode` names the routing tier that handled this, so a test — and a log
    // reader — can tell "bound to a subscription" from "stored globally and
    // fanned out". They differ in who ends up owning the edition.
    return { outcome: 'stored', issueId: issue.id, created, notified, mode: 'master' };
  }

  const { sender, subscription } = await upsertSenderAndSubscription({ prisma }, user.id, parsed);
  const { issue, created } = await storeEmailIssue(
    { prisma, signer },
    { senderId: sender.id, parsed, sanitized },
  );

  // A sender the user already unsubscribed from kept mailing: keep the
  // issue (audit trail) but archive it for this user immediately.
  //
  // Anything that isn't ACTIVE counts, not just UNSUBSCRIBED. A subscription
  // sits at PAUSED whenever the user asked to stop but the publisher never
  // confirmed — which, with no List-Unsubscribe headers to act on, is the
  // common case rather than the edge one. Testing for UNSUBSCRIBED alone let
  // exactly those keep landing in the inbox.
  let autoArchived = false;
  if (subscription.status !== 'ACTIVE') {
    const alreadyArchived = await prisma.userIssueEvent.findFirst({
      where: { userId: user.id, issueId: issue.id, eventType: 'ARCHIVED' },
      select: { id: true },
    });
    if (!alreadyArchived) {
      await prisma.userIssueEvent.create({
        data: { userId: user.id, issueId: issue.id, eventType: 'ARCHIVED', occurredAt: new Date() },
      });
    }
    autoArchived = true;
    logger.info(
      { issueId: issue.id, userId: user.id, senderId: sender.id },
      'issue from unsubscribed sender auto-archived',
    );
  }

  await prisma.rawInboundEmail.update({
    where: { id: rawInboundEmailId },
    data: {
      processedAt: new Date(),
      classification: 'newsletter',
      detectionScore: detection.score,
      detectionSignals: detection.signals,
    },
  });

  logger.info(
    { rawInboundEmailId, issueId: issue.id, created, subscriptionId: subscription.id },
    'inbound email ingested',
  );

  if (created && deps.onIssueStored) {
    try {
      await deps.onIssueStored(issue.id);
    } catch {
      // best-effort; must never fail ingestion
    }
  }

  // Alert the recipient that a new edition arrived — even with Nevarro closed.
  // Skipped for senders they've unsubscribed from (the issue was auto-archived).
  if (!autoArchived && deps.onIssueCreated) {
    try {
      await deps.onIssueCreated(user.id, issue.id);
    } catch {
      // best-effort notification; never fail ingestion
    }
  }

  return { outcome: 'stored', issueId: issue.id, created, autoArchived };
}

/**
 * BullMQ worker for the email.ingest queue.
 *
 * @param {IngestionDeps & { connection: import('bullmq').ConnectionOptions }} opts
 * @returns {Worker}
 */
export function createEmailIngestionWorker(opts) {
  const { connection, logger, ...deps } = opts;

  const worker = new Worker(
    EMAIL_INGESTION_QUEUE,
    async (job) => processRawInboundEmail({ ...deps, logger }, job.data.rawInboundEmailId),
    { connection, concurrency: 5 },
  );

  worker.on('failed', (job, err) => {
    logger.error(
      { jobId: job?.id, rawInboundEmailId: job?.data?.rawInboundEmailId, err: err.message },
      'email ingestion failed',
    );
  });

  return worker;
}
