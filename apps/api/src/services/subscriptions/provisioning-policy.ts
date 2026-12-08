/**
 * The pure decision at the heart of the subscription engine: given what we
 * learned while trying to set a subscription up, what state is it actually in?
 *
 * Kept free of Prisma and fetch on purpose — the interesting part is the policy,
 * and a truth table is far easier to trust than an integration test. The impure
 * half lives in `subscription-manager.ts`.
 *
 * The one rule that shapes everything: **we only claim ACTIVE when we have
 * evidence.** Either editions are already in the user's inbox (the feed parsed),
 * or the publisher's own API confirmed the subscribe. Anything else is an honest
 * "you need to finish this yourself" — which is a better experience than a green
 * check that quietly never delivers.
 */

/** Why a human has to finish the job. Reported, never worked around. */
export type VerificationReason =
  | 'captcha'
  /**
   * The publication charges money. Only the reader can authorise that, so this
   * is a handoff by nature and not a failure — the price is stated up front and
   * they pay the publisher directly.
   */
  | 'payment_required'
  | 'email_confirmation'
  | 'publisher_restriction'
  | 'no_public_signup'
  | 'provider_error';

/**
 * What the publisher's own signup API said, when we were able to ask. Mirrors
 * `SignupOutcome` in `services/search/app/signup.py`, plus `unavailable` for the
 * cases where the bridge never got an answer at all.
 *
 * `no_handler` and `attempt_failed` were split out of `signup_pending` because
 * that one value covered three situations with different meanings — and the
 * important one was invisible. A handler that ran and was refused looked exactly
 * like a provider that has no handler, so a broken Substack handler (26% of the
 * catalog) would have read as normal operation indefinitely.
 *
 * **The split is deliberately not visible to the user.** `decideProvisioning`
 * treats all three identically — see `isAwaitingUser` — because what a reader
 * should do is the same in every case: finish at the publisher. The distinction
 * exists so an operator can tell a bug from the shape of the world.
 */
export type ProviderSignupOutcome =
  | 'subscribed'
  | 'signup_pending'
  | 'no_handler'
  | 'attempt_failed'
  | 'failed'
  | 'unavailable';

/**
 * The outcomes that mean "no publisher confirmation, and a human can finish it".
 *
 * Grouped in one place so the three-way split cannot leak into the decision by
 * accident: a new outcome added to the union without being added here changes
 * what a user sees, which is the opposite of what the split is for.
 */
function isAwaitingUser(outcome: ProviderSignupOutcome): boolean {
  return outcome === 'signup_pending' || outcome === 'no_handler' || outcome === 'attempt_failed';
}

export type ProvisionDecision =
  | { state: 'ACTIVE'; via: 'rss' | 'api'; detail: string }
  | {
      state: 'VERIFICATION_REQUIRED';
      reason: VerificationReason;
      verificationUrl: string | null;
      detail: string;
    }
  | { state: 'FAILED'; reason: VerificationReason; detail: string };

export interface ProvisioningInput {
  /**
   * Editions this subscriber can actually read right now — every edition stored
   * for the sender, **not** the rows the current call happened to insert.
   *
   * The distinction is the whole bug this field was renamed to fix. `contentHash`
   * is `sha256(senderId + ':' + guid)`, global by design because master mode
   * stores one edition per publication and fans it out. So the *second* person to
   * subscribe to a publication inserts nothing, and a count of rows-inserted-now
   * reads as "this publisher delivers nothing" when in fact forty editions are
   * sitting in their inbox. That sent every subscriber after the first to
   * `FAILED / no_public_signup`.
   */
  deliverableIssues: number;
  /** The feed URL that actually parsed, if any. */
  resolvedFeedUrl: string | null;
  /** Verdict from the publisher's signup API, when one was reachable. */
  providerOutcome: ProviderSignupOutcome;
  /** Where a human can finish signing up. */
  signupUrl: string | null;
  /**
   * The publication charges money.
   *
   * A property of the *publication*, not of one reader's tap — see
   * `NewsletterSource.paid`. It has to be publication-level because the decision
   * it drives ("never submit this form") is the same for every reader.
   */
  paid?: boolean;
  /** substack | ghost | beehiiv | … — drives the wording, not the outcome. */
  platform: string | null;
}

/**
 * Platforms that mail a confirmation link rather than subscribing outright. The
 * distinction only changes the copy the user sees ("check your inbox" vs "the
 * publisher needs you to confirm"), so an unknown platform degrades gracefully.
 */
const DOUBLE_OPT_IN_PLATFORMS = new Set(['substack', 'ghost', 'beehiiv', 'buttondown']);

export function decideProvisioning(input: ProvisioningInput): ProvisionDecision {
  // 1. Editions are already readable. Whatever else happened, this subscription
  //    is doing its job right now — that's the strongest evidence there is.
  if (input.deliverableIssues > 0) {
    // Deliberately not "Seeded N…": a second subscriber seeds nothing and still
    // has every one of these editions to read, so wording it as an insert would
    // be false for them in exactly the case this rule exists to cover.
    return {
      state: 'ACTIVE',
      via: 'rss',
      detail: `${input.deliverableIssues} recent edition${input.deliverableIssues === 1 ? '' : 's'} from the publisher's feed ${input.deliverableIssues === 1 ? 'is' : 'are'} ready to read.`,
    };
  }

  // 2. The publication charges money, so a form is never ours to submit.
  //
  //    Placed *after* rule 1 on purpose: a paid publication with a genuinely
  //    full-text public feed is already delivering the real thing from a source
  //    the publisher chose to make public, and that stays ACTIVE. This rule is
  //    unreachable in that case by construction, so the RSS short-circuit is
  //    untouched.
  //
  //    Placed *before* rules 3 and 4. Rule 4 is `if (input.signupUrl)`, a
  //    catch-all that would otherwise swallow every paid publication into a
  //    generic "quick verification step" and lose the price. Rule 3 is a
  //    provider *claim*, and on a paid publication the only thing that claim
  //    can honestly mean is a free tier — nobody's card was charged. Rule 1
  //    outranks this one because readable editions are evidence rather than a
  //    claim; a provider outcome is not.
  //
  //    **Why this is a gate and not a preference.** Measured across the catalog
  //    from clean egress, 8 of the 9 paid publications LOCATE a signup form —
  //    almost certainly a free-tier or newsletter-only box beside the paywall.
  //    Left to the ordinary path we would fill it, receive a 200, and record a
  //    subscription that never delivers the thing the reader tapped. A located
  //    paywall form is a trap, and an HTTP 200 is not an oracle.
  if (input.paid) {
    return {
      state: 'VERIFICATION_REQUIRED',
      reason: 'payment_required',
      verificationUrl: input.signupUrl,
      detail:
        'This publication charges for a subscription. Pay the publisher directly and ' +
        'Nevarro handles everything else — we never take payment.',
    };
  }

  // 3. The publisher's own API confirmed the subscribe. No editions yet simply
  //    means the next one hasn't been sent.
  if (input.providerOutcome === 'subscribed') {
    return {
      state: 'ACTIVE',
      via: 'api',
      detail: 'The publisher confirmed the subscription. New editions will arrive as they publish.',
    };
  }

  // 4. Somewhere for the user to finish. This is the common case for anything
  //    behind a CAPTCHA, a double opt-in, or a paywalled signup.
  if (input.signupUrl) {
    const doubleOptIn =
      isAwaitingUser(input.providerOutcome) ||
      (input.platform !== null && DOUBLE_OPT_IN_PLATFORMS.has(input.platform));
    return {
      state: 'VERIFICATION_REQUIRED',
      reason: doubleOptIn ? 'email_confirmation' : 'publisher_restriction',
      verificationUrl: input.signupUrl,
      detail: doubleOptIn
        ? 'This publisher confirms every signup. Complete it once and Nevarro takes it from there.'
        : 'This publisher requires a quick verification step before it will send editions.',
    };
  }

  // 5. No feed, no API, nowhere to send them. Say so plainly rather than
  //    leaving a subscription pending forever.
  if (input.providerOutcome === 'failed') {
    return {
      state: 'FAILED',
      reason: 'provider_error',
      detail:
        "The publisher's signup rejected the request, and it has no public feed to fall back on.",
    };
  }
  return {
    state: 'FAILED',
    reason: 'no_public_signup',
    detail: 'We could not find a feed or a public signup page for this publisher.',
  };
}

/**
 * States a subscription can move to once it exists. Used by the manager to keep
 * every transition idempotent — re-subscribing, a duplicate webhook, or a double
 * click must never move a working subscription backwards.
 *
 * `ACTIVE` is deliberately terminal-ish: the only way out is an explicit
 * unsubscribe. A later delivery hiccup shouldn't demote a subscription the user
 * is actively reading.
 */
const ALLOWED_TRANSITIONS: Record<ProvisionStateName, ProvisionStateName[]> = {
  PENDING: ['PENDING', 'VERIFICATION_REQUIRED', 'ACTIVE', 'FAILED', 'CANCELLED'],
  VERIFICATION_REQUIRED: ['VERIFICATION_REQUIRED', 'ACTIVE', 'FAILED', 'CANCELLED'],
  // A failed setup can be retried, and retrying starts over.
  FAILED: ['PENDING', 'VERIFICATION_REQUIRED', 'ACTIVE', 'FAILED', 'CANCELLED'],
  ACTIVE: ['ACTIVE', 'CANCELLED'],
  // Re-subscribing after a cancel is a fresh setup.
  CANCELLED: ['PENDING', 'VERIFICATION_REQUIRED', 'ACTIVE', 'FAILED', 'CANCELLED'],
};

export type ProvisionStateName =
  | 'PENDING'
  | 'VERIFICATION_REQUIRED'
  | 'ACTIVE'
  | 'FAILED'
  | 'CANCELLED';

export function canTransition(from: ProvisionStateName, to: ProvisionStateName): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}
