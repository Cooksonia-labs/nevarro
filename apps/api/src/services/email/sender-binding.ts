/**
 * Bind mail that arrived on a reader's **bare** account address to the
 * subscription it belongs to, using the sending domain.
 *
 * ## Why this tier has to exist
 *
 * Tier 0 (`resolveIngestAlias`) identifies a subscription exactly, because the
 * reader signed up with a per-source alias — `u-XXXX+morningbrew@…` — and only
 * one subscription owns that address. It is the right answer whenever it is
 * available.
 *
 * It is not always available. A minority of publishers reject plus-addressing
 * outright: Morning Brew's signup API answers a `+` address with
 * `202 {"message":"Something went wrong."}` and the same payload on the bare
 * address with `200`. `services/subscriptions/ingest-alias.ts` has always
 * described the alias as an optimisation rather than a requirement, and the
 * subscribe worker now falls back to the account's bare address when a plus
 * address is refused. The trade it documents is exactly this: such mail routes
 * by **sender** rather than by alias.
 *
 * Before this module, there was no sender route that could reach a subscribed
 * row. The delivery fell through to master ingestion, which stores one global
 * edition keyed by sender and fans it out — correct for a shared address, wrong
 * for a copy addressed to one reader. Measured in production on 2026-09-03: a
 * genuine Morning Brew edition ("☕️ Fanciful food") classified `newsletter` at
 * 55, stored against a freshly minted `crew@morningbrew.com` sender, with
 * `deliveredToUserId` null and `subscriptionId` null on the raw row — while the
 * reader's actual Morning Brew subscription sat at `RUNG_DOWN`, untouched.
 *
 * ## Why it is security-sensitive
 *
 * Binding decides that a message *belongs to* a subscription. Get it wrong and
 * arbitrary mail attaches to a reader's subscription, promotes it to delivering,
 * and is filed as that publication's content. So the answer is yes only when all
 * of the following hold, and the refusal is a named value in every other case:
 *
 * 1. **The envelope recipient resolves to exactly one user.** Envelope, never a
 *    `To:`/`Cc:` header — headers are written by the sender, so a header match
 *    says only "the sender claims this is for that reader". This mirrors the
 *    `viaEnvelope` gate master mode already uses before it will mint anything.
 * 2. **That user holds a subscription whose publication domain matches the
 *    sender's**, on the registrable domain, never a substring. `notmorningbrew.com`
 *    and `morningbrew.com.evil.co` both fail, which a substring test would not.
 * 3. **That subscription has a signup in flight** — a non-terminal
 *    `subscribeState`. A row the reader never asked us to subscribe for (null
 *    state, ingestion-born) cannot be bound *by ingestion*, which would be
 *    circular; a `CANCELLED` row stays cancelled no matter who keeps mailing.
 *
 * A fourth, from the call site: suspect mail never binds. Sender authentication
 * that did not align may attribute a delivery but must never create trust — the
 * same rule the alias path applies before it promotes.
 *
 * ## The ambiguity rule, and why registrable-domain matching alone is not enough
 *
 * `registrableDomain` folds `foo.substack.com` and `bar.substack.com` onto
 * `substack.com`. A reader with two Substack subscriptions would therefore have
 * every Substack delivery match both, and picking either is a coin flip that
 * files one publication's edition under the other. The ingestion worker warns
 * about precisely this collapse where it links senders.
 *
 * So: exact host wins outright; the registrable-domain fallback applies only
 * when it names **exactly one** candidate. Two matches is `ambiguous`, which is
 * a refusal — a wrong bind is worse than none, and the delivery still reaches
 * the reader by the master path it would have taken anyway.
 */
import { registrableDomain } from './spoof-guard.js';
import { isTerminalSubscribeState } from '../subscriptions/confirmation-detector.js';

/**
 * The shape the ingestion worker already selects for an aliased subscription.
 * Deliberately structural rather than a Prisma payload type: this module is
 * pure, and the test fixtures are plain objects.
 */
export interface BindingCandidate {
  id: string;
  userId: string;
  senderId: string;
  sourceId: string | null;
  subscribeState: string | null;
  /** Delivery state. `UNSUBSCRIBED` means the reader said stop. */
  status: string;
  /** `CANCELLED` is what `unsubscribeUserFromSource` writes. */
  provisionState: string;
  /**
   * The per-source alias minted for this subscription, when our own one-click
   * signup ran for it. Null on a row ingestion created from arriving mail.
   */
  ingestAddress: string | null;
  /**
   * Sending hosts this subscription has already been bound to, read from its
   * `SubscriptionEvent` trail. Empty when it has never been bound.
   *
   * This is what lets a bind survive its own success: once a delivery promotes
   * the row out of every non-terminal state, the recorded binding is stronger
   * evidence that the reader asked for this publication than the state is —
   * it is a fact about a delivery that already happened.
   */
  priorBoundHosts: readonly string[];
  /** The catalog row, when the subscription came from one. */
  source: { domain: string | null; platform: string | null } | null;
  /** Who actually mails. Present on every subscription. */
  sender: { domain: string | null } | null;
}

export type BindingRefusal =
  /** No envelope match, or the recipient belongs to no live account. */
  | 'no_recipient_account'
  /** The match came from a `To:`/`Cc:` header, which the sender wrote. */
  | 'header_only_recipient'
  /** Sender authentication did not align. */
  | 'suspect_auth'
  /** The `From:` address has no usable domain. */
  | 'no_sender_domain'
  /** The reader holds no subscription to this publication. */
  | 'no_domain_match'
  /** The reader unsubscribed. Nothing a publisher keeps sending overturns that. */
  | 'revoked_subscription'
  /** Every domain match is terminal, and none has a prior binding to fall back on. */
  | 'no_pending_subscription'
  /** The only matches are rows ingestion created; we never signed up for them. */
  | 'no_requested_subscription'
  /** More than one in-flight subscription matches; picking one would be a guess. */
  | 'ambiguous'
  /** A shared-platform apex named no publication. See F-16. */
  | 'platform_needs_list_id'
  /**
   * `List-ID` named one of the reader's publications and the `From:` address
   * named a different one. Neither is trusted over the other (F-18).
   */
  | 'list_id_conflict';

/** How the winning candidate was matched. Recorded in the audit trail. */
export type BindingMatchKind = 'host' | 'list-id' | 'registrable';

export interface BindingEvidence {
  /** The `From:` domain, as sent. */
  senderHost: string;
  /** What it reduced to for the fallback comparison. */
  senderRegistrable: string;
  /** The publication domain that matched. */
  matchedDomain: string;
  matchKind: BindingMatchKind;
  /** The subscription's state at the moment of binding. */
  subscribeState: string | null;
  /** How many in-flight subscriptions the reader holds to *any* publication. */
  candidatesConsidered: number;
}

export type BindingVerdict =
  | { bound: false; reason: BindingRefusal }
  | { bound: true; subscription: BindingCandidate; evidence: BindingEvidence };

/**
 * The publication domain to compare against, preferring the catalog entry.
 *
 * The catalog knows `morningbrew.com`; the synthetic discovery sender
 * (`feed+morningbrew-com@discovered.flimsi.local`) carries the same value in its
 * own `domain` column, so either works here. They are tried in that order
 * because a catalogued domain is a fact about the publication while a sender
 * domain is a fact about one address.
 */
function publicationDomain(candidate: BindingCandidate): string | null {
  const domain = candidate.source?.domain ?? candidate.sender?.domain ?? null;
  if (!domain) return null;
  const trimmed = domain.trim().toLowerCase().replace(/\.$/, '');
  return trimmed.length > 0 ? trimmed : null;
}

/** The host part of an email address, lowercased and without a trailing dot. */
function hostOf(address: string | null | undefined): string | null {
  if (!address) return null;
  const at = address.lastIndexOf('@');
  const host = (at === -1 ? address : address.slice(at + 1))
    .trim()
    .toLowerCase()
    .replace(/\.$/, '');
  // A bare label with no dot is not a routable publication domain, and matching
  // one would let `localhost`-shaped junk bind.
  return host.includes('.') ? host : null;
}

/**
 * The publication host named by a `List-ID` header, if any.
 *
 * RFC 2919 puts an identifier in angle brackets, and every list-native platform
 * fills it with the *publication*, not the platform:
 *
 *   List-ID: Stratechery <stratechery.substack.com>
 *   List-ID: Morning Brew Daily <daily.morningbrew.com>
 *
 * (Both measured — `tests/fixtures/eml/substack-newsletter.eml` and
 * `mailchimp-newsletter.eml`.) That is exactly the identity the `From:` domain
 * loses on a shared platform, which is why it is worth reading.
 *
 * Returns the bracketed value lowercased, or the whole trimmed value when a
 * sender omits the brackets. Null when there is nothing usable.
 */
export function listIdHost(listId: string | null | undefined): string | null {
  if (!listId) return null;
  const bracketed = /<([^>]+)>/.exec(listId);
  const raw = (bracketed?.[1] ?? listId).trim().toLowerCase().replace(/\.$/, '');
  return raw.includes('.') ? raw : null;
}

/**
 * Choose the subscription an inbound message belongs to, by sending domain.
 *
 * Pure. The caller supplies every subscription the resolved reader holds; this
 * decides which one — if any — the delivery may be attributed to, and refuses
 * with a named reason otherwise.
 *
 * @param fromEmail  the message's `From:` address
 * @param candidates every subscription belonging to the resolved reader
 * @param listId     the raw `List-ID` header, used only to disambiguate
 */
export function chooseSenderBinding(
  fromEmail: string | null | undefined,
  candidates: readonly BindingCandidate[],
  listId?: string | null,
): BindingVerdict {
  const senderHost = hostOf(fromEmail);
  if (!senderHost) return { bound: false, reason: 'no_sender_domain' };
  const senderRegistrable = registrableDomain(senderHost);

  // Domain first, then state — so "you are not subscribed to this publication"
  // and "your signup already finished" stay distinguishable in the logs. They
  // call for different follow-up, and collapsing them hides which one happened.
  // How the sending host relates to a publication's domain. The old test folded
  // both to two labels, which cannot tell these three apart — and the first two
  // are opposites. F-16.
  //
  //   'exact'      morningbrew.com        is  morningbrew.com
  //   'subdomain'  mail.morningbrew.com   under morningbrew.com   (publisher's own)
  //   'apex'       substack.com           over  strat.substack.com (shared platform)
  //
  // `apex` is the one that names nothing: on a shared platform every
  // publication mails from the same host, so the `From:` domain identifies the
  // platform and not the publication. It is admitted here and then required to
  // be resolved by `List-ID` below.
  const relationOf = (candidate: BindingCandidate): 'exact' | 'subdomain' | 'apex' | null => {
    const domain = publicationDomain(candidate);
    if (!domain) return null;
    if (domain === senderHost) return 'exact';
    if (senderHost.endsWith(`.${domain}`)) return 'subdomain';
    if (domain.endsWith(`.${senderHost}`)) return 'apex';
    return null;
  };

  const domainMatches = candidates.filter((candidate) => relationOf(candidate) !== null);
  if (domainMatches.length === 0) return { bound: false, reason: 'no_domain_match' };

  // The reader said stop. A publisher who keeps mailing does not get to
  // overturn that, and this must be its own gate rather than a side effect of
  // another one: `unsubscribeUserFromSource` writes `status: UNSUBSCRIBED` and
  // `provisionState: CANCELLED` but leaves `subscribeState` untouched, so a
  // revoked row is still *non-terminal* by the state test below. What has been
  // rejecting it is the alias filter — that function also nulls `ingestAddress`
  // — which is a fact about a different function's implementation, not a gate.
  const live = domainMatches.filter(
    (candidate) => candidate.status !== 'UNSUBSCRIBED' && candidate.provisionState !== 'CANCELLED',
  );
  if (live.length === 0) return { bound: false, reason: 'revoked_subscription' };

  // Condition 3: a signup is in flight — **or** this subscription has already
  // been bound to this sending host before.
  //
  // The state test alone cannot survive its own success. `subscribeState` goes
  // terminal the moment the edition oracle promotes a subscription to ACTIVE,
  // and every edition after that would stop binding and fall back to master
  // storage with `deliveredToUserId` null — a personalized copy, carrying the
  // reader's name and their unique List-Unsubscribe link, filed as everyone's.
  //
  // A prior recorded binding is the better evidence anyway. "This reader's
  // envelope address received mail from this host and we attributed it" is a
  // delivery that already happened; the state is only a guess about one in
  // progress. It is written by this module (`bindingReason`), so it cannot be
  // forged by a sender.
  const bindable = live.filter(
    (candidate) =>
      !isTerminalSubscribeState(candidate.subscribeState) ||
      candidate.priorBoundHosts.includes(senderHost),
  );
  if (bindable.length === 0) return { bound: false, reason: 'no_pending_subscription' };
  const inFlight = bindable;

  // Only a subscription **we** signed up for may be bound to.
  //
  // A minted alias is the evidence: the one-click tap mints one before it ever
  // contacts a publisher, and nothing else does. A row without one was created
  // by ingestion *from arriving mail*, so binding mail to it is circular — the
  // same objection as the null-state gate above, and it is not hypothetical.
  //
  // Measured on production, 2026-09-03. The reader holds two `morningbrew.com`
  // subscriptions: the tapped one (aliased, catalogued, RUNG_DOWN) and one
  // ingestion minted at 09:56 when the first unbound edition arrived from
  // `crew@morningbrew.com` (no alias, no source, REQUESTED). Both are in
  // flight, both match the host exactly, so the ambiguity rule below refused
  // the bind — the duplicate ingestion created was blocking the delivery that
  // would have created no duplicate.
  const requested = inFlight.filter((candidate) => Boolean(candidate.ingestAddress));
  if (requested.length === 0) return { bound: false, reason: 'no_requested_subscription' };

  // Exact host beats everything: the publisher mails from the publication's own
  // domain, so there is nothing to disambiguate.
  const exact = requested.filter((candidate) => publicationDomain(candidate) === senderHost);

  // Then `List-ID`, which is what makes a shared platform workable.
  //
  // On Substack every publication mails from `<name>@substack.com`, so the
  // `From:` domain identifies the *platform* and not the publication: a reader
  // with two Substack subscriptions had every Substack delivery refused as
  // `ambiguous`. Measured on production — one reader with three tapped Substack
  // publications, all three refused, 18 of 21 subscriptions attributable
  // overall. Substack is 14 of the 237-publication catalog, so this is a large
  // and permanent hole rather than an edge case.
  //
  // **It narrows, it never authorizes.** The candidate set here has already
  // passed the `From:`-domain gate above, so a forged `List-ID` can only choose
  // differently among publications this reader is *already* subscribed to on
  // the sending domain — exactly what a forged `From:` could do today. It
  // cannot reach a publication the sender's domain does not match, which is
  // what would make it a widening of trust.
  const byListId = (() => {
    const host = listIdHost(listId);
    if (!host) return [];
    return requested.filter((candidate) => publicationDomain(candidate) === host);
  })();

  // `List-ID` outranks an exact `From:` host match, which is not the obvious
  // ordering and was not my first guess.
  //
  // The catalog test found the case: `newsletter.pragmaticengineer.com` mails
  // from the apex `pragmaticengineer.com` — and the apex is *itself a separate
  // publication in the catalog*. So the exact host match is real and points at
  // the wrong row, while `List-ID` names the publication correctly. `From:`
  // identifies the sending infrastructure; `List-ID` identifies the list. When
  // they disagree, the list is the answer to the question being asked.
  //
  // Safe for the same reason as above: `byListId` is filtered out of
  // `requested`, which has already passed the `From:`-domain gate. Reordering
  // preferences inside an authorized set is not a widening of it.
  // A publisher's own sending subdomain (`mail.morningbrew.com` for
  // `morningbrew.com`) is a genuine identification and binds without a
  // `List-ID`. A shared-platform apex is not, and must not.
  const ownSubdomain = requested.filter((candidate) => relationOf(candidate) === 'subdomain');

  // F-18: `List-ID` may disambiguate, but it may not *contradict* the `From:`
  // address. Two shapes of contradiction, both refused rather than resolved:
  //
  //  1. On a shared platform the publication is named by the local part —
  //     `stratechery@substack.com` is `stratechery.substack.com`. A `List-ID`
  //     naming the reader's *other* Substack would file one publication's
  //     edition under another's. Measured in the review: it bound.
  //  2. The sender's own host is exactly one of the reader's publications and
  //     `List-ID` names one that is not under that host. A publisher's own
  //     subdomain list (`newsletter.pragmaticengineer.com` mailed from
  //     `pragmaticengineer.com`) is under the sending host, so it is not a
  //     contradiction and still wins — that is the #484 case.
  //
  // Refusing sends the edition down the master path, exactly as the other
  // refusals here do; a wrong bind is the worse outcome.
  const listChoice = byListId.length === 1 ? byListId[0] : undefined;
  if (listChoice) {
    const localPart = (fromEmail ?? '')
      .slice(0, (fromEmail ?? '').lastIndexOf('@'))
      .trim()
      .toLowerCase();
    const namedByLocalPart = localPart
      ? requested.filter(
          (candidate) =>
            relationOf(candidate) === 'apex' &&
            publicationDomain(candidate) === `${localPart}.${senderHost}`,
        )
      : [];
    const namedOther = namedByLocalPart.length === 1 && namedByLocalPart[0] !== listChoice;

    const listHost = listIdHost(listId);
    const exactOther =
      exact.length === 1 &&
      exact[0] !== listChoice &&
      listHost !== null &&
      !listHost.endsWith(`.${senderHost}`);

    if (namedOther || exactOther) return { bound: false, reason: 'list_id_conflict' };
  }

  const chosenFrom =
    byListId.length === 1
      ? byListId
      : exact.length > 0
        ? exact
        : ownSubdomain.length > 0
          ? ownSubdomain
          : null;

  // Only shared-platform candidates are left and nothing named which one.
  //
  // This is the F-16 gate. Falling through to the full candidate set here is
  // what let an attacker's own free Substack bind to a reader's unrelated
  // Substack subscription: every Substack mails from `substack.com`, so the
  // `From:` domain matched, and with a single candidate the ambiguity rule
  // never fired. A reader holding exactly one subscription on a platform — the
  // new reader, which is to say the first hundred strangers — was the exposed
  // case.
  //
  // Refusing is the honest answer, and #484 already established it for the
  // no-`List-ID` case: nothing in the message says which publication this is,
  // and a wrong bind files one publication's edition under another. The
  // delivery still reaches the reader by the master path it would have taken.
  if (!chosenFrom) return { bound: false, reason: 'platform_needs_list_id' };
  if (chosenFrom.length > 1) return { bound: false, reason: 'ambiguous' };

  const subscription = chosenFrom[0];
  if (!subscription) return { bound: false, reason: 'no_domain_match' };

  return {
    bound: true,
    subscription,
    evidence: {
      senderHost,
      senderRegistrable,
      matchedDomain: publicationDomain(subscription) ?? senderHost,
      matchKind: byListId.length === 1 ? 'list-id' : exact.length > 0 ? 'host' : 'registrable',
      subscribeState: subscription.subscribeState,
      candidatesConsidered: candidates.length,
    },
  };
}

/**
 * The marker every binding audit line starts with. Also the query prefix for
 * finding those rows again.
 */
export const BINDING_REASON_PREFIX = 'sender-binding';

/**
 * The audit line written to `SubscriptionEvent.reason` when a binding is made.
 *
 * The event's `fromState` and `toState` are the same value on purpose: binding
 * attributes a delivery, it does not move the machine. What makes the row worth
 * keeping is that it names the evidence, so a bind that turns out to be wrong is
 * something you can find and explain rather than something invisible.
 *
 * ## Why this is `key=value` and not a sentence
 *
 * The row is read back — `parseBoundHost` below — to decide whether a later
 * delivery may bind to a subscription whose signup has finished. That makes the
 * format a contract, not prose, and it has to be parseable without ambiguity:
 * the host is a field with a delimiter, never a word inside a sentence.
 *
 * `SubscriptionEvent` has no structured column (`reason` is free text, and
 * `toState` is a `SubscribeState` enum with nowhere to smuggle a marker), so
 * this is the available mechanism short of a migration. Production held zero
 * rows in the previous sentence format when this changed, so there is no
 * back-compat arm to keep.
 */
export function bindingReason(evidence: BindingEvidence): string {
  return [
    BINDING_REASON_PREFIX,
    `host=${evidence.senderHost}`,
    `matched=${evidence.matchedDomain}`,
    `kind=${evidence.matchKind}`,
    `state=${evidence.subscribeState ?? 'null'}`,
    `candidates=${evidence.candidatesConsidered}`,
  ].join(' ');
}

/**
 * The sending host a binding audit line records, or null if the line is not one.
 *
 * **Exact field equality, never a substring search.** The obvious
 * implementation — `reason.includes(host)` — is wrong in a way that matters: a
 * stored binding to `morningbrew.com` would be matched by a later delivery from
 * `notmorningbrew.com`, handing an attacker-controlled lookalike domain the
 * reuse path that exists to bypass the state gate. Anchoring on `host=` and
 * comparing the whole field is what makes that impossible.
 */
export function parseBoundHost(reason: string | null | undefined): string | null {
  if (!reason || !reason.startsWith(`${BINDING_REASON_PREFIX} `)) return null;
  for (const field of reason.split(' ')) {
    if (field.startsWith('host=')) {
      const host = field.slice('host='.length).trim().toLowerCase();
      return host.length > 0 ? host : null;
    }
  }
  return null;
}
