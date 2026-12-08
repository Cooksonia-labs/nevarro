/**
 * The Subscription Manager — one place that owns "what does it mean for a user
 * to follow a publication", from the click to the first edition landing.
 *
 * Deliberately a **thin layer over machinery that already exists**:
 *   - `materializeSubscription` (newsletter-seed-service) upserts the sender and
 *     the `Subscription` row and seeds recent editions from the public feed.
 *   - `attemptProviderSignup` defers to the Python signup engine for the two
 *     platforms with public subscribe endpoints.
 *   - the three-tier unsubscribe cascade is *injected*, never reimplemented —
 *     the route passes the same one `POST /subscriptions/:id/unsubscribe` uses.
 *
 * What's genuinely new is the provisioning state machine and the honest
 * verification handoff: when a publisher needs a human (CAPTCHA, double opt-in,
 * a paywall), we say so and hand over a link. **CAPTCHA is only ever reported,
 * never solved** — and note that `verificationAcknowledged` records that the user
 * went off to finish signup but does *not* flip the subscription to ACTIVE. Only
 * a real delivered edition does that, because only that proves it worked.
 */

import type {
  DeliverySource,
  FeedState,
  Prisma,
  PrismaClient,
  ProvisionState,
  ServiceState,
} from '@prisma/client';
import { EXCERPT_READ_SECONDS, serviceStateForSource } from '../capability/service-state.js';
import type { Config } from '../../config.js';
import { getAccountEmail } from '../accounts/account-service.js';
import { generateIngestAlias } from './ingest-alias.js';
import { materializeSubscription } from '../newsletter-seed-service.js';
import type { SignedUrlSigner } from '../r2.js';
import type { DnsLookup } from '../url-guard.js';
import { recordResolvedFeed, upsertSource, type SourceRecord } from '../sources/source-service.js';
import { attemptProviderSignup } from './provider-signup.js';
import { subscribeJobId } from '../../workers/job-ids.js';
import type { SubscribeJobData } from '../../workers/queues.js';
import { advanceTo, applyTransition } from './subscribe-state-store.js';
import type { SubscribeState } from './subscribe-state.js';
import {
  canTransition,
  decideProvisioning,
  type ProvisionDecision,
  type ProvisionStateName,
  type VerificationReason,
} from './provisioning-policy.js';

export interface SubscriptionManagerDeps {
  prisma: PrismaClient;
  config: Config;
  /** R2 signer for seeded issue HTML. Absent -> the route 503s before we get here. */
  signer: SignedUrlSigner;
  /** Override the feed fetch (tests). */
  seedFetch?: typeof fetch;
  /** Override the SSRF-guard DNS resolver (tests). */
  seedDnsLookup?: DnsLookup;
  /** Override the provider-signup fetch (tests). */
  signupFetch?: typeof fetch;
  /** Absolute base for /proxy/image rewrites in seeded issue HTML. */
  proxyBase?: string;
  /**
   * Fired for a seeded edition whose feed gave only an excerpt — wired by the
   * caller to the `issue.hydrate` queue.
   *
   * Optional, and absent is a correct configuration rather than a broken one:
   * the row is stored `PENDING`, which claims no read time and renders as a
   * link, and the backfill sweep picks it up later. The failure mode of not
   * wiring this is "hydrated late", never "mislabelled".
   */
  onThinIssueStored?: (issueId: string) => void | Promise<void>;
  /**
   * The existing three-tier unsubscribe cascade, injected by the route. Absent
   * means we still mark the subscription cancelled locally — telling the
   * publisher is best-effort and must not block the user's intent.
   */
  runUnsubscribeCascade?: (subscriptionId: string) => Promise<void>;
  /**
   * One-click subscribe: the producer side of `subscribe.provision`.
   *
   * Absent (tests, and any caller that has not wired it) means the tap behaves
   * exactly as it did before — the synchronous provider attempt above and
   * nothing after it. Present means the tap hands the outcome to the worker.
   *
   * Only `add` is used, so a test passes `{ add: vi.fn() }` rather than Redis.
   */
  subscribeQueue?: {
    add: (name: string, data: SubscribeJobData, opts?: object) => Promise<unknown>;
  };
  now?: () => Date;
}

export interface SubscribeToSourceInput {
  domain: string;
  name: string;
  description?: string | null | undefined;
  category?: string | null | undefined;
  website?: string | null | undefined;
  signupUrl?: string | null | undefined;
  rssUrl?: string | null | undefined;
  platform?: string | null | undefined;
  costCents?: number | null | undefined;
  /**
   * The publication charges money.
   *
   * Comes from the client because only the search catalog knows it, and a
   * first-ever subscribe happens before any `NewsletterSource` row exists to
   * have been backfilled. Stored on the source so every later attempt — a
   * worker retry, the sweeper, another reader — knows without the client.
   */
  paid?: boolean | undefined;
  /**
   * Bind to an existing sender rather than deriving one from `domain`.
   *
   * Callers that already know the sender — a stack item, a recommendation — must
   * pass it. `ensureSender` keys on the synthetic `feed+<slug>@…` address, so a
   * domain-only subscribe lands on the discovery sender even when a real
   * email-ingested one exists for that domain, quietly subscribing the user to a
   * different row than the one they pointed at.
   */
  senderId?: string | null | undefined;
  /**
   * Billing cycle for a paid plan ("month" / "year"), recorded alongside
   * `costCents` by the cost tracker.
   *
   * Node has no column for it — it lives only in `search_catalog_subscription`,
   * so this is a pass-through to the signup bridge. It exists because the
   * paid-plan flow sends both and dropping one silently halves the record.
   */
  period?: string | null | undefined;
}

/**
 * The only subscription DTO that crosses the wire.
 *
 * It now carries `ingestAddress` — **to its owner, and to nobody else.** That
 * reverses the previous rule ("never leaves the server, not even to its owner"),
 * deliberately: the product invariant is that every reader has their own address,
 * and a reader cannot sign up at a publisher with an address they were never
 * handed. Withholding it left the honest `VERIFICATION_REQUIRED` handoff sending
 * people to a signup form with nothing to type, so they used their personal
 * inbox and the edition never reached Nevarro at all.
 *
 * What did **not** change, and must not: no reader ever sees another reader's
 * address, and the alias grants no read access to anything. Authorization for an
 * edition is `deliveredToUserId` plus a subscription, never possession of an
 * address — so knowing an alias, your own or anyone's, opens no inbox.
 * `tests/subscription-email-privacy.test.ts` and
 * `tests/sealed-box-isolation.test.js` hold both halves.
 */
export interface SourceSubscriptionStatus {
  subscriptionId: string;
  sourceId: string;
  sourceName: string;
  domain: string;
  provisionState: ProvisionStateName;
  detail: string | null;
  /** Where the user finishes signup. Only set for VERIFICATION_REQUIRED. */
  verificationUrl: string | null;
  /**
   * How editions actually reach this subscription — the thing `provisionState`
   * deliberately does not say. ACTIVE has meant two materially different things
   * since the day it existed: the publisher is mailing you, or we are reading a
   * public feed on your behalf and the publisher has never heard of you.
   */
  deliverySource: DeliverySource;
  /**
   * True when `deliverySource` was assumed by the backfill rather than watched
   * as it happened. Travels to the client because a UI that renders a guess and
   * an observation identically launders one into the other.
   */
  deliverySourceInferred: boolean;
  /**
   * Where to subscribe directly with the publisher, when we know. Offered on an
   * RSS subscription — the one case where there is something better to move to.
   */
  publisherSignupUrl: string | null;
  /**
   * **This reader's own** address for this publication — what they type into the
   * publisher's signup form so the edition comes back here instead of to their
   * personal inbox. Null when aliasing is off or minting failed, in which case
   * there is simply nothing to offer.
   *
   * Only ever the caller's: both routes that return this DTO query
   * `subscription` filtered by `userId`. Never add a listing endpoint that
   * returns this type for rows the caller does not own.
   */
  ingestAddress: string | null;
  /**
   * Editions **this call inserted**. Zero for every subscriber after the first,
   * because `contentHash` is global — see `ProvisioningInput.deliverableIssues`.
   * Kept because a first subscriber's "we just fetched 8 for you" is a real,
   * different thing to say; never read it as "how much is there to read".
   */
  issuesSeeded: number;
  /**
   * Editions this reader **can read right now**, which is the number the state
   * and the copy are both derived from. The client had only `issuesSeeded`, so
   * subscriber #2 of a healthy publication was shown "8 recent editions are
   * ready to read" and "Nothing has arrived from this feed yet" in the same
   * modal — one sentence apart, both from this payload.
   */
  deliverableIssues: number;
  /**
   * True when the feed backing this subscription carries summaries rather than
   * articles. Server-side because only the server sees body sizes: the client
   * previously stood in editions-received for thickness, which is a different
   * axis and answers a different question.
   *
   * Null when there is nothing to judge (no editions, or delivery isn't RSS).
   */
  feedDeliversExcerpts: boolean | null;
  /**
   * The route this publication is served by, as derived by `deriveServiceState`
   * and persisted on the source. Lets the client say *why* a reader is being
   * asked to finish something — a paywall, a human check, or a gap in our
   * automation — rather than inferring one reason from `provisionState`.
   *
   * Mirrored in `@nevarro/api-client`; keep the two in step.
   */
  serviceState: ServiceState;
  updatedAt: string;
}

/**
 * Recent editions read like excerpts rather than articles.
 *
 * `readTimeSeconds` is already stored per edition (240 wpm, floored at 30s), so
 * this needs no new column and no second measurement pipeline. The **median**
 * over a small recent window, not the mean: a publication that mixes one long
 * essay into a run of link-roundups should not be called full-text on the
 * strength of the outlier.
 *
 * The threshold is `EXCERPT_READ_SECONDS`, imported from `capability/service-state.ts`
 * rather than declared here. It used to be a local `const 90`, and it now has a
 * second consumer — the per-issue hydration predicate — so two copies would be
 * two thresholds waiting to disagree about the same publication.
 */
const EXCERPT_SAMPLE = 8;

async function summarizeEditions(
  prisma: PrismaClient,
  senderId: string,
): Promise<{ deliverableIssues: number; feedDeliversExcerpts: boolean | null }> {
  const deliverableIssues = await prisma.newsletterIssue.count({ where: { senderId } });
  if (deliverableIssues === 0) return { deliverableIssues, feedDeliversExcerpts: null };

  const recent = await prisma.newsletterIssue.findMany({
    where: { senderId },
    orderBy: { receivedAt: 'desc' },
    take: EXCERPT_SAMPLE,
    select: { readTimeSeconds: true },
  });
  const times = recent
    .map((issue) => issue.readTimeSeconds)
    .filter((seconds): seconds is number => typeof seconds === 'number')
    .sort((a, b) => a - b);
  if (times.length === 0) return { deliverableIssues, feedDeliversExcerpts: null };

  const mid = Math.floor(times.length / 2);
  const median = times.length % 2 ? times[mid]! : (times[mid - 1]! + times[mid]!) / 2;
  return { deliverableIssues, feedDeliversExcerpts: median < EXCERPT_READ_SECONDS };
}

export class SourceNotFoundError extends Error {
  constructor(message = 'Source not found') {
    super(message);
    this.name = 'SourceNotFoundError';
  }
}

export class SubscriptionNotFoundError extends Error {
  constructor(message = 'Subscription not found') {
    super(message);
    this.name = 'SubscriptionNotFoundError';
  }
}

/**
 * The `via` the policy already computes, in the shape the column stores.
 *
 * Only an ACTIVE decision carries a `via` — the other states describe a
 * subscription that is not delivering anything, so there is no source to record
 * and `UNKNOWN` is the honest answer rather than a default standing in for one.
 */
function deliverySourceFor(decision: ProvisionDecision): DeliverySource {
  if (decision.state !== 'ACTIVE') return 'UNKNOWN';
  return decision.via === 'api' ? 'PUBLISHER' : 'RSS';
}

/**
 * `PUBLISHER` is sticky **until an explicit un-stick signal — and no such signal
 * exists yet.** Read that as a known gap, not as "PUBLISHER is permanent truth".
 *
 * Why it is sticky at all: `decideProvisioning` checks readable editions (rule 1)
 * *before* a provider confirmation (rule 2), so any subscription whose publisher
 * also runs a feed resolves to `via: 'rss'` on every subsequent run. Taking that
 * at face value would relabel a reader who is genuinely receiving email as "via
 * web feed" the next time they touched the subscription — discarding an observed
 * fact in favour of a weaker one that merely happens to be evaluated first. The
 * two are not mutually exclusive; email is the better channel when it exists.
 *
 * **The same lie, opposite sign, is now possible.** If publisher delivery ever
 * stops — a hard bounce, the publisher purging their list, or the reader rotating
 * their inbound address — this column keeps asserting `PUBLISHER` while the
 * content quietly comes from RSS again. Nothing detects that today.
 *
 * First candidate trigger is **address rotation**: `AccountAddress.retiredAt`
 * already exists, and a publisher still mailing a retired address is exactly the
 * case where `PUBLISHER` becomes false and nothing notices. Tracked in
 * `followups/publisher-delivery-has-no-unstick-signal.md`; deliberately not built
 * here.
 */
function nextDeliverySource(current: DeliverySource, decision: ProvisionDecision): DeliverySource {
  const next = deliverySourceFor(decision);
  if (current === 'PUBLISHER' && next === 'RSS') return 'PUBLISHER';
  return next;
}

/**
 * Explicit — never a bare row, because of `ingestAddress`. `satisfies` rather
 * than `as const`: the readonly types `as const` produces stop Prisma narrowing
 * the return type, so the result would be typed as the *whole* row (alias
 * included) even though the runtime query is correctly narrowed.
 */
const SUBSCRIPTION_STATE_SELECT = {
  id: true,
  // Which sender the reader actually reads from, so edition counts can be keyed
  // on the row they hold rather than on the source's canonical sender — under
  // master ingestion those are routinely two different rows.
  senderId: true,
  status: true,
  provisionState: true,
  provisionDetail: true,
  deliverySource: true,
  deliverySourceInferred: true,
  // Selected on purpose, and only reachable through the two owner-scoped
  // subscription-status routes — see `SourceSubscriptionStatus.ingestAddress`.
  // Both queries below are filtered by `userId`, so a row here is always the
  // caller's own.
  ingestAddress: true,
  updatedAt: true,
  source: {
    select: { id: true, name: true, domain: true, signupUrl: true, serviceState: true },
  },
} satisfies Prisma.SubscriptionSelect;

interface SubscriptionStateRow {
  id: string;
  senderId: string;
  provisionState: ProvisionState;
  provisionDetail: string | null;
  deliverySource: DeliverySource;
  deliverySourceInferred: boolean;
  ingestAddress: string | null;
  updatedAt: Date;
  source: {
    id: string;
    name: string;
    domain: string;
    signupUrl: string | null;
    serviceState: ServiceState;
  } | null;
}

function toStatus(
  row: SubscriptionStateRow,
  fallback: { sourceId: string; sourceName: string; domain: string },
  issuesSeeded: number,
  editions: { deliverableIssues: number; feedDeliversExcerpts: boolean | null } = {
    deliverableIssues: 0,
    feedDeliversExcerpts: null,
  },
): SourceSubscriptionStatus {
  return {
    subscriptionId: row.id,
    sourceId: row.source?.id ?? fallback.sourceId,
    sourceName: row.source?.name ?? fallback.sourceName,
    domain: row.source?.domain ?? fallback.domain,
    provisionState: row.provisionState,
    detail: row.provisionDetail,
    // Only surface a signup link when the user actually has something to do.
    verificationUrl:
      row.provisionState === 'VERIFICATION_REQUIRED' ? (row.source?.signupUrl ?? null) : null,
    deliverySource: row.deliverySource,
    deliverySourceInferred: row.deliverySourceInferred,
    // Deliberately the same URL as `verificationUrl`, under a second name and a
    // different condition — they are different offers. `verificationUrl` is
    // "your subscription does not work until you do this"; this is "it works,
    // and there is a better channel available". Collapsing them into one field
    // would make the UI infer intent from `provisionState`, which is exactly the
    // conflation `deliverySource` exists to end.
    publisherSignupUrl:
      row.provisionState === 'ACTIVE' && row.deliverySource === 'RSS'
        ? (row.source?.signupUrl ?? null)
        : null,
    issuesSeeded,
    deliverableIssues: editions.deliverableIssues,
    // Only an RSS-fed subscription has a feed to be thin. A publisher-delivered
    // edition is whatever the publisher sent, and saying "this feed carries
    // summaries" about a channel that is not a feed would be noise at best.
    feedDeliversExcerpts: row.deliverySource === 'RSS' ? editions.feedDeliversExcerpts : null,
    // Withheld once the subscription is CANCELLED: the reader asked to stop, and
    // handing back the address to sign up again would be the opposite of what
    // they just did. Every other state is a live subscription they may want to
    // move onto the publisher's own list.
    ingestAddress: row.provisionState === 'CANCELLED' ? null : row.ingestAddress,
    // Falls back to NEEDS_RECIPE when the subscription has no source row at all
    // — a sender the reader reached some other way. That is exactly what the
    // value means (no route derived), so the fallback is the honest answer
    // rather than a placeholder.
    serviceState: row.source?.serviceState ?? 'NEEDS_RECIPE',
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Subscribe a user to a publication and report honestly where that got to.
 *
 * Order matters. We seed from the feed *first* because a parsed feed both proves
 * the publication is real and puts something readable in the inbox immediately —
 * at which point we don't care what any signup API says. Only when there's
 * nothing to read do we ask the provider, and only when that can't help do we
 * hand the user a link.
 */
/**
 * What we know about this publication's feed right now.
 *
 * Deliberately narrow. `FULL` is claimed only when editions are genuinely
 * readable — that is the same evidence the RSS short-circuit acts on, and it is
 * the one signal here that is a measurement rather than an inference. A feed URL
 * we resolved but have read nothing from is `UNKNOWN`, not `NONE`: the schema is
 * explicit that those are different, and guessing `NONE` would write off a
 * publication whose feed we simply have not fetched yet.
 */
function sourceFeedState(deliverableIssues: number, feedUrl: string | null): FeedState {
  if (deliverableIssues > 0) return 'FULL';
  return feedUrl ? 'UNKNOWN' : 'NONE';
}

export async function subscribeUserToSource(
  deps: SubscriptionManagerDeps,
  userId: string,
  input: SubscribeToSourceInput,
): Promise<SourceSubscriptionStatus> {
  const now = deps.now ?? (() => new Date());

  const source = await upsertSource(deps, {
    domain: input.domain,
    name: input.name,
    description: input.description,
    category: input.category,
    website: input.website,
    signupUrl: input.signupUrl,
    rssUrl: input.rssUrl,
    platform: input.platform,
    paid: input.paid,
  });

  // Reuse the existing materialize path verbatim: sender upsert, subscription
  // upsert, SSRF-guarded feed fetch, sanitize + store, dedupe on content hash.
  const materialized = await materializeSubscription(
    {
      prisma: deps.prisma,
      signer: deps.signer,
      ...(deps.seedFetch ? { fetchImpl: deps.seedFetch } : {}),
      ...(deps.seedDnsLookup ? { dnsLookup: deps.seedDnsLookup } : {}),
      ...(deps.proxyBase !== undefined ? { proxyBase: deps.proxyBase } : {}),
      ...(deps.onThinIssueStored ? { onThinIssueStored: deps.onThinIssueStored } : {}),
    },
    userId,
    {
      newsletterId: source.id,
      name: source.name,
      domain: source.domain,
      ...(source.signupUrl ? { signupUrl: source.signupUrl } : {}),
      ...(source.category ? { category: source.category } : {}),
      ...(input.costCents != null ? { costCents: input.costCents } : {}),
      ...(source.rssUrl ? { feedUrl: source.rssUrl } : {}),
      ...(input.senderId ? { senderId: input.senderId } : {}),
    },
  );

  // What this subscriber can actually read, which is **not** what this call
  // inserted. `materialized.issuesSeeded` counts rows created just now, and
  // `contentHash` is `sha256(senderId + ':' + guid)` — global, because master
  // mode stores one edition per publication and fans it out. So the second
  // person to subscribe to anything inserts zero rows while inheriting every
  // edition already stored for that sender.
  //
  // Reading rows-inserted-now as "does this publication deliver" is what sent
  // every subscriber after the first to FAILED with "we could not find a feed",
  // while the editions sat readable in their inbox. All three gates below want
  // this number, not that one.
  const editions = await summarizeEditions(deps.prisma, materialized.senderId);
  const { deliverableIssues } = editions;

  // Remember the sender and the feed URL that actually worked, so the 6h poller
  // can go straight there instead of re-guessing conventional paths.
  await upsertSource(deps, {
    domain: source.domain,
    name: source.name,
    senderId: materialized.senderId,
    ...(deliverableIssues > 0 ? { status: 'ACTIVE' as const } : {}),
  });
  await recordResolvedFeed(deps, source.id, materialized.feedUrl, now());

  // Mint the alias BEFORE any provider signup, because the signup is the one
  // moment we hand an address to a publisher and it has to be the address that
  // identifies *this* subscription. Allocating it afterwards — as this used to
  // — meant the publisher only ever learned the bare account address, so the
  // alias was minted, indexed, and never used by anything.
  const ingestAddress = await allocateIngestAlias(
    deps,
    userId,
    materialized.subscriptionId,
    source,
  );

  // Always tell the search service, and **always attempt the signup**.
  //
  // Recording and signing up are two concerns sharing one endpoint. Conflating
  // them is what left the catalog store out of sync — skipping the call when the
  // feed seeded meant the follow was never recorded, so Discover kept showing
  // real subscriptions as not subscribed. That half is unchanged: the call is
  // never skipped outright.
  //
  // What changed: the signup used to be gated on `deliverableIssues > 0`, so a
  // publication whose feed happened to parse was **never asked** for an email
  // subscription. That had the priority backwards. Nevarro is an inbox for
  // newsletters, not a feed reader — RSS is the bootstrap so a new account isn't
  // empty, and the emailed edition is the product. A feed that parses is not a
  // reason to decline the better source, especially when `custom` publishers
  // median ~2.9 KB per item against ~22 KB for a full edition.
  //
  // The old gate justified itself as "every subscriber after the first pays for
  // a signup on a publication already delivering to them". That reasoning does
  // not survive per-reader aliases: subscriber #2 holds their own
  // `u-XXXX+slug@` address and is *not* subscribed at the publisher merely
  // because subscriber #1 is. Their signup is not a duplicate — skipping it is
  // precisely what left them reading excerpts forever.
  //
  // The two costs this creates are handled elsewhere, deliberately not here:
  // feed-refresh suppression once `deliverySource = PUBLISHER` lives in
  // `workers/feed-refresh-worker.ts`, and the duplicate-edition question is
  // recorded in `followups/email-first-delivery.md`.
  const providerResult = await attemptProviderSignup(
    { config: deps.config, ...(deps.signupFetch ? { fetchImpl: deps.signupFetch } : {}) },
    {
      userId,
      // The **domain**, not `source.id`. The search service keys catalog
      // subscriptions by the same id its `/discover` results carry, which is the
      // domain; `source.id` is a Nevarro cuid. Sending the cuid records a row
      // nothing can ever match — the exact drift this change exists to remove —
      // and `_catalog.by_id` would miss on it too, pushing a genuine catalog
      // newsletter down the web-result branch for no reason.
      newsletterId: source.domain,
      name: source.name,
      domain: source.domain,
      signupUrl: source.signupUrl,
      ...(ingestAddress ? { subscribeEmail: ingestAddress } : {}),
      // The paid plan travels with the signup, not separately — the search
      // service's cost tracker is the only place it is recorded.
      ...(input.costCents != null ? { costCents: input.costCents } : {}),
      ...(input.period ? { period: input.period } : {}),
    },
  );

  // No override any more. The previous code reported `unavailable` when it had
  // deliberately not asked, so the policy never saw a real outcome for a
  // publication with a feed. We now always ask, so the provider's own answer is
  // the honest one to hand to `decideProvisioning`.
  const provider = providerResult;

  // The provider may know a better signup URL than the catalog did.
  const signupUrl = source.signupUrl ?? provider.signupUrl;
  if (!source.signupUrl && provider.signupUrl) {
    await upsertSource(deps, {
      domain: source.domain,
      name: source.name,
      signupUrl: provider.signupUrl,
    });
  }

  const decision = decideProvisioning({
    deliverableIssues,
    resolvedFeedUrl: materialized.feedUrl,
    providerOutcome: provider.outcome,
    signupUrl: signupUrl ?? null,
    platform: source.platform,
    // From the stored source, not from `input`. The request may come from a
    // surface that never saw the catalog; the column is the fact that outlives
    // one reader's tap, and `upsertSource` above has already raised it if this
    // caller knew.
    paid: source.paid,
  });

  // Record how this publication is served, on the path that actually decides it.
  //
  // `deriveServiceState` calls itself "THE ONLY PLACE THE ANSWER IS DECIDED" and
  // the schema comment says the column "cannot drift from the live decision
  // because both come from the same pure function". Neither was true: the
  // function's only caller was a one-shot backfill script, nothing anywhere
  // wrote `serviceState`, and every source row in production sat at the column
  // default. This is the call that makes the comments accurate.
  //
  // Best-effort. A reader's subscribe must not fail because we could not record
  // a derived label about the publisher — the subscription itself is the thing
  // they asked for, and this is bookkeeping on top of it.
  const serviceState = serviceStateForSource({
    feedState: sourceFeedState(deliverableIssues, materialized.feedUrl),
    // Null until `signup_recipes` is seeded, which it never has been in any
    // environment. The source's own signup URL is what stops that meaning "no
    // route" for the entire catalog.
    recipe: null,
    source: { signupUrl, paid: source.paid },
  });
  try {
    await deps.prisma.newsletterSource.update({
      where: { id: source.id },
      data: { serviceState, serviceStateAt: new Date() },
    });
  } catch (err) {
    // Swallowed on purpose, and logged rather than silent.
    console.warn(
      `[subscribe] could not record serviceState for ${source.domain}:`,
      err instanceof Error ? err.message : err,
    );
  }

  const current = await deps.prisma.subscription.findUniqueOrThrow({
    where: { id: materialized.subscriptionId },
    select: { provisionState: true, provisionUpdatedAt: true, deliverySource: true },
  });
  // `provisionState` defaults to ACTIVE at the column level so existing rows
  // needed no backfill — which means a row this manager has never touched looks
  // "already active" even though it was created a millisecond ago. A null
  // `provisionUpdatedAt` is the reliable "never provisioned" signal, and on that
  // first pass the decision always wins.
  //
  // After that the transition guard applies, so a double click, or a
  // re-subscribe whose feed happened to be down that minute, can't demote a
  // subscription the user is actively reading.
  const firstProvision = current.provisionUpdatedAt === null;
  const nextState: ProvisionStateName =
    firstProvision || canTransition(current.provisionState, decision.state)
      ? decision.state
      : current.provisionState;

  // ORDER MATTERS: the hand-off runs BEFORE the legacy update.
  //
  // The walk's `commitTransition` writes `provisionState =
  // toProvisionState(subscribeState)` by design, and AWAITING_CONFIRMATION
  // derives to PENDING. Running it after the update below silently overwrote
  // the decision this function just made, so the DB said PENDING while the DTO
  // returned to the caller said ACTIVE. Exactly the clobber that bit
  // `confirmPendingSignup`, and it stayed hidden here until the queue guard was
  // removed, because before that the walk never ran at all.
  // One-click: hand the rest to the worker and return. Never awaited for its
  // *outcome* — only for the enqueue itself — because the whole point is that
  // the reader's tap does not wait on somebody else's signup form.
  await handOffToSubscribeWorker(deps, {
    subscriptionId: materialized.subscriptionId,
    userId,
    sourceId: source.id,
    domain: source.domain,
    providerSubmitted: decision.state === 'ACTIVE' && decision.via === 'api',
    now: now(),
  });

  const row = await deps.prisma.subscription.update({
    where: { id: materialized.subscriptionId },
    data: {
      sourceId: source.id,
      status: 'ACTIVE',
      provisionState: nextState,
      // Only rewrite the explanation when the state actually moved — otherwise
      // a re-subscribe would overwrite "waiting on the publisher" with a
      // description of an attempt that changed nothing.
      //
      // `deliverySource` rides the same guard for the same reason, and one
      // sharper one: a subscription the publisher confirmed months ago is
      // PUBLISHER, and a re-subscribe whose feed happens to seed would otherwise
      // quietly rewrite that to RSS — losing the better provenance to a run that
      // changed nothing.
      ...(nextState === decision.state
        ? {
            provisionDetail: decision.detail,
            deliverySource: nextDeliverySource(current.deliverySource, decision),
            // Written by the manager watching it happen, so never inferred.
            deliverySourceInferred: false,
          }
        : {}),
      provisionUpdatedAt: now(),
      ...(ingestAddress ? { ingestAddress } : {}),
    },
    select: SUBSCRIPTION_STATE_SELECT,
  });

  return toStatus(
    row,
    { sourceId: source.id, sourceName: source.name, domain: source.domain },
    materialized.issuesSeeded,
    editions,
  );
}

/**
 * Record what the synchronous attempt above actually achieved, then enqueue if
 * it did not finish the job.
 *
 * ## Why this is conditional rather than "always enqueue"
 *
 * `attemptProviderSignup` is rung 1 — a platform's own API — and it runs
 * inline. When it submitted, enqueueing would send the worker to climb the
 * ladder at the same publication and **submit a second time**. A duplicate
 * signup is not a harmless retry: it is a second request at a publisher who
 * already has this address, and it is exactly the sort of thing that turns a
 * good-citizen integration into a blocked one.
 *
 * So the manager reports what it did, in the machine's own vocabulary, and the
 * worker only gets the rows rung 1 could not finish.
 *
 * ## Why three transitions rather than one
 *
 * `REQUESTED -> AWAITING_CONFIRMATION` is not a legal move, and it should not
 * be: the row genuinely passed through resolving and submitting, and an audit
 * trail that skipped them would describe a shortcut the code does not take.
 *
 * ## Why nothing here can throw
 *
 * A subscription the reader can see already exists by this point. Failing the
 * request because Redis blinked would show them an error for work that
 * succeeded, and the sweeper recovers a `REQUESTED` row after ten minutes —
 * which is precisely the case it was written for.
 */
async function handOffToSubscribeWorker(
  deps: SubscriptionManagerDeps,
  args: {
    subscriptionId: string;
    userId: string;
    sourceId: string;
    domain: string;
    providerSubmitted: boolean;
    now: Date;
  },
): Promise<void> {
  // The state walk is NOT conditional on a queue. It used to be, and that made
  // the whole thing dead code in production: `server.ts` injects no
  // `subscribeQueue`, so this returned on its first line and `subscribeState`
  // was never written by the live subscribe path. Gating the confirmation
  // reader on a field nothing writes would have traded one silent failure for
  // another.
  //
  // Recording where the publisher relationship is, and handing work to a
  // worker, are two different jobs. Only the second needs a queue.
  try {
    if (args.providerSubmitted) {
      const walk: [SubscribeState, string][] = [
        ['RESOLVING', 'provider handler matched this platform'],
        ['SUBMITTING', 'submitting via the platform API (rung 1)'],
        ['AWAITING_CONFIRMATION', 'platform API accepted the signup'],
      ];
      for (const [to, reason] of walk) {
        const res = await applyTransition(deps.prisma, args.subscriptionId, to, {
          reason,
          rung: 1,
          now: args.now,
        });
        // Lost a race with the worker or a second tab. Stop rather than force:
        // whoever holds the row is further along than we are.
        if (!res.applied) return;
      }
      return;
    }

    // Nothing was submitted inline, so the row stays wherever it is — which for
    // a fresh subscribe is REQUESTED, a non-terminal state. That is correct and
    // load-bearing: the alias has already been minted and passed to the signup
    // bridge, so a confirmation may legitimately arrive before any worker
    // touches the row, and gate 1 must not refuse it.
    await deps.subscribeQueue?.add(
      'subscribe',
      { subscriptionId: args.subscriptionId, domain: args.domain },
      { jobId: subscribeJobId(args.userId, args.sourceId) },
    );
  } catch {
    // Deliberately swallowed, and deliberately not logged from here — the
    // manager has no logger, and the sweeper's next pass reports the same fact
    // with the subscription id attached.
  }
}

/**
 * Mint the per-source alias, once. Never overwrites an existing one — the
 * address is already out there with the publisher — and never throws: an alias
 * is an optimisation, so failing to mint one must not fail the subscribe.
 */
async function allocateIngestAlias(
  deps: SubscriptionManagerDeps,
  userId: string,
  subscriptionId: string,
  source: SourceRecord,
): Promise<string | null> {
  if (deps.config.INGEST_ALIAS_MODE !== 'plus') return null;

  const existing = await deps.prisma.subscription.findUnique({
    where: { id: subscriptionId },
    select: { ingestAddress: true },
  });
  if (existing?.ingestAddress) return null;

  const base = await getAccountEmail(deps.prisma, userId);
  if (!base) return null;

  return generateIngestAlias(deps.prisma, base, source.domain);
}

/**
 * Stop following a publication: run the publisher-facing cascade if we have one,
 * then mark the row cancelled locally regardless.
 *
 * Both status fields move together — `UNSUBSCRIBED` (delivery) and `CANCELLED`
 * (provisioning) — so the two machines can never disagree about whether the user
 * still wants this. The alias is released, which frees the unique index and
 * stops alias routing; any straggler edition then falls through to master
 * fan-out, whose `status: 'ACTIVE'` filter already skips this row.
 *
 * **Every** row for the publication, not the first one found. A reader who
 * subscribed by domain and later received email holds two — the feed sender and
 * the sender the publisher mails from — and cancelling one would leave the other
 * ACTIVE, so master fan-out would keep reaching them and the publication would
 * reappear in a list that shows the two as one entry.
 */
export async function unsubscribeUserFromSource(
  deps: SubscriptionManagerDeps,
  userId: string,
  sourceId: string,
): Promise<SourceSubscriptionStatus> {
  const now = deps.now ?? (() => new Date());

  const rows = await deps.prisma.subscription.findMany({
    where: { userId, sourceId },
    select: {
      id: true,
      deliverySource: true,
      source: { select: { id: true, name: true, domain: true } },
    },
  });
  if (rows.length === 0) throw new SubscriptionNotFoundError();

  // Run the cascade against the row the publisher would recognise. Only a
  // publisher-delivered row carries their List-Unsubscribe headers; a feed
  // sender has nobody to tell, so starting there would waste the one tier that
  // can actually stop the mail.
  const existing = rows.find((r) => r.deliverySource === 'PUBLISHER') ?? rows[0]!;

  if (deps.runUnsubscribeCascade) {
    try {
      await deps.runUnsubscribeCascade(existing.id);
    } catch {
      // Telling the publisher is best-effort. The user's intent is recorded
      // either way, and the cascade has its own retry machinery.
    }
  }

  const cancelled = {
    status: 'UNSUBSCRIBED',
    provisionState: 'CANCELLED',
    provisionDetail: 'You unsubscribed from this publication.',
    provisionUpdatedAt: now(),
    ingestAddress: null,
  } as const;

  if (rows.length > 1) {
    await deps.prisma.subscription.updateMany({
      where: { userId, sourceId, id: { not: existing.id } },
      data: cancelled,
    });
  }

  const row = await deps.prisma.subscription.update({
    where: { id: existing.id },
    data: cancelled,
    select: SUBSCRIPTION_STATE_SELECT,
  });

  return toStatus(
    row,
    {
      sourceId,
      sourceName: existing.source?.name ?? '',
      domain: existing.source?.domain ?? '',
    },
    0,
  );
}

/** Where a user's subscription to a source stands. Owner-scoped; 404 on miss. */
export async function checkSubscriptionStatus(
  deps: SubscriptionManagerDeps,
  userId: string,
  sourceId: string,
): Promise<SourceSubscriptionStatus> {
  const row = await deps.prisma.subscription.findFirst({
    where: { userId, sourceId },
    select: SUBSCRIPTION_STATE_SELECT,
  });
  if (!row) throw new SubscriptionNotFoundError();

  const seeded = row.source
    ? await deps.prisma.newsletterIssue.count({
        where: { sender: { source: { id: row.source.id } } },
      })
    : 0;
  // Keyed on the subscription's own sender, not the source's canonical one:
  // this is "what can *this* reader open", and a domain-form subscribe binds to
  // the synthetic discovery sender while email lands on the publisher's real one.
  const editions = await summarizeEditions(deps.prisma, row.senderId);

  return toStatus(
    row,
    { sourceId, sourceName: row.source?.name ?? '', domain: row.source?.domain ?? '' },
    seeded,
    editions,
  );
}

/**
 * Record that a subscription needs a human, or that the user has gone off to
 * provide one.
 *
 * The `captcha` reason is only ever reachable through this function — nothing
 * attempts to solve one, by design. Calling this with `acknowledged` restarts
 * the clock on a handoff but pointedly leaves the state at
 * VERIFICATION_REQUIRED: clicking "Continue" is not evidence that signup
 * succeeded, and showing a green check before the first edition lands would be a
 * lie the user only discovers a week later.
 */
export async function handleVerificationRequired(
  deps: SubscriptionManagerDeps,
  userId: string,
  sourceId: string,
  reason: VerificationReason,
  options: { verificationUrl?: string | null; acknowledged?: boolean } = {},
): Promise<SourceSubscriptionStatus> {
  const now = deps.now ?? (() => new Date());

  const existing = await deps.prisma.subscription.findFirst({
    where: { userId, sourceId },
    select: { id: true, provisionState: true, source: { select: { name: true, domain: true } } },
  });
  if (!existing) throw new SubscriptionNotFoundError();

  if (options.verificationUrl && existing.source) {
    await upsertSource(deps, {
      domain: existing.source.domain,
      name: existing.source.name,
      signupUrl: options.verificationUrl,
    });
  }

  const detail = options.acknowledged
    ? 'Waiting on the publisher — this turns active as soon as the first edition arrives.'
    : detailForReason(reason);

  const nextState: ProvisionStateName = canTransition(
    existing.provisionState,
    'VERIFICATION_REQUIRED',
  )
    ? 'VERIFICATION_REQUIRED'
    : existing.provisionState;

  const row = await deps.prisma.subscription.update({
    where: { id: existing.id },
    data: {
      provisionState: nextState,
      provisionDetail: detail,
      provisionUpdatedAt: now(),
    },
    select: SUBSCRIPTION_STATE_SELECT,
  });

  return toStatus(
    row,
    {
      sourceId,
      sourceName: existing.source?.name ?? '',
      domain: existing.source?.domain ?? '',
    },
    0,
  );
}

/**
 * Promote a subscription whose double opt-in confirmation we just completed.
 *
 * The counterpart to {@link handleVerificationRequired}: that one records "the
 * publisher needs a human", this one records that the human's part is done and
 * we finished it for them. Called only from the confirmation loop, which has
 * already proved the message was a confirmation for *this* subscription and has
 * already fetched the link successfully.
 *
 * `deliverySource` becomes `PUBLISHER` with `deliverySourceInferred: false` —
 * this is observed, not assumed. We followed the publisher's own confirmation
 * link and it accepted.
 *
 * ⚠️ `PUBLISHER` is sticky (`nextDeliverySource` refuses PUBLISHER → RSS) and
 * nothing un-sticks it — see `followups/publisher-delivery-has-no-unstick-signal.md`.
 * That follow-up was latent because nothing could reach `PUBLISHER`; this
 * function is what makes it reachable.
 *
 * Routed through `canTransition` rather than writing the row directly so an
 * unsubscribed or already-cancelled row can't be dragged back to ACTIVE.
 */
export async function confirmPendingSignup(
  deps: Pick<SubscriptionManagerDeps, 'prisma'> & { now?: () => Date },
  subscriptionId: string,
): Promise<{ promoted: boolean; from: ProvisionStateName }> {
  const now = deps.now ?? (() => new Date());

  const existing = await deps.prisma.subscription.findUnique({
    where: { id: subscriptionId },
    select: { id: true, provisionState: true },
  });
  if (!existing) throw new SubscriptionNotFoundError();

  if (!canTransition(existing.provisionState, 'ACTIVE')) {
    return { promoted: false, from: existing.provisionState };
  }

  // ORDER MATTERS: the state-machine walk runs FIRST, the legacy column write
  // second.
  //
  // `commitTransition` writes `provisionState = toProvisionState(subscribeState)`
  // by design — one value decided, one derived. During the transition period
  // that derivation and the legacy meaning disagree: VERIFYING derives to
  // PENDING, while `provisionState: ACTIVE` is the documented, UI-facing answer
  // to "can the reader see content" and is true for a row whose feed parsed.
  // Running the walk second silently clobbered it and turned a confirmed
  // subscription's chip back to Connecting. Task 6 collapses the two; until
  // then the legacy write is last and wins.
  // The subscribe state machine goes to VERIFYING, **never to ACTIVE**.
  //
  // A followed confirmation link proves the publisher accepted us. It does not
  // prove they will ever send anything, and `ACTIVE` in this machine means "an
  // edition arrived" — reachable only from VERIFYING, and only by the edition
  // oracle. Writing it here would rebuild the exact bug this design exists to
  // remove: the Substack handler calling a 2xx success, never once observed
  // delivering.
  //
  // `provisionState: ACTIVE` above is deliberately left alone. It answers a
  // different question — "can the reader see content" — and for a row whose
  // feed already parsed it is true. The two columns are orthogonal on purpose
  // (docs/ACCOUNT-ARCHITECTURE.md §3); collapsing them is Task 6's cutover, not
  // this change's.
  await advanceTo(deps.prisma, existing.id, 'VERIFYING', {
    reason: 'confirmation link followed; waiting on a real edition',
    detail: 'Confirmed with the publisher — waiting for the first edition.',
    now: now(),
  });

  await deps.prisma.subscription.update({
    where: { id: existing.id },
    data: {
      provisionState: 'ACTIVE',
      provisionDetail: 'Confirmed with the publisher — editions arrive by email from here.',
      provisionUpdatedAt: now(),
      deliverySource: 'PUBLISHER',
      deliverySourceInferred: false,
    },
  });

  return { promoted: true, from: existing.provisionState };
}

function detailForReason(reason: VerificationReason): string {
  switch (reason) {
    case 'captcha':
      // Stated plainly: we do not solve these, and we don't pretend to.
      return 'This publisher uses a CAPTCHA on signup, which only a person can complete.';
    case 'payment_required':
      // Never "we couldn't finish this one". Nothing failed: the publication
      // costs money and only the reader can authorise that. Saying it as a
      // failure would be both wrong and discouraging, and the reader would be
      // told to "tick a box" about a subscription that costs $39.99 a month.
      return 'This publication charges for a subscription. Pay the publisher directly and Nevarro handles the rest — we never take payment.';
    case 'email_confirmation':
      return 'This publisher confirms every signup. Complete it once and Nevarro takes it from there.';
    case 'publisher_restriction':
      return 'This publisher requires a quick verification step before it will send editions.';
    case 'no_public_signup':
      return 'We could not find a feed or a public signup page for this publisher.';
    case 'provider_error':
      return "The publisher's signup rejected the request. You can finish it manually.";
  }
}
