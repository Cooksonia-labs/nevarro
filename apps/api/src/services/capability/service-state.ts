import type { FeedState, ServiceState } from '@prisma/client';
import { NewsletterIssueKind } from '@prisma/client';

/**
 * What we can actually do for a reader who subscribes to a publication.
 *
 * THIS IS THE ONLY PLACE THE ANSWER IS DECIDED. `NewsletterSource.serviceState`
 * is this function's output persisted so the backlog is one indexed query
 * instead of a scan; it is never a second opinion. The live subscribe path calls
 * the same function with fresh inputs, so a stale column can be wrong about a
 * row but can never disagree with the decision actually taken for a user — the
 * usual failure mode of a denormalised status column.
 *
 * Pure: no Prisma, no fetch, no clock. Same shape as `provisioning-policy.ts`,
 * and for the same reason — a truth table is worth being able to test as one.
 */

/**
 * The line between "an edition" and "a headline and a link", in seconds of
 * reading. Roughly 360 words at the 240 wpm the sanitizer counts with.
 *
 * Measured across the seed catalog's real feeds this separates cleanly rather
 * than finely: Substack and Ghost publications sit at a median 22–30 KB per
 * item, while a third of the `custom` publishers sit under 4 KB and a visible
 * tail — Stratechery at 150 B/item, The Diff at 131 B, Web Tools Weekly at
 * 31 B — carry a headline and a link. There is nothing near the line.
 *
 * **Lives here so there is exactly one number.** Two consumers ask related but
 * distinct questions of it, and they must not drift apart:
 *
 *   - `subscription-manager.ts` takes the **median** over a recent window to
 *     classify a whole *feed* as THIN (rule 3 below).
 *   - `article-extract/hydrate-service.ts` applies it to a **single issue** to
 *     decide whether to go and fetch the real article.
 *
 * Per-issue rather than per-feed for the second, deliberately: a feed mixes
 * full posts with link-roundups, and a median is the wrong instrument for
 * "is *this* row a stub".
 */
export const EXCERPT_READ_SECONDS = 90;

/**
 * Is this one edition's stored body too short to be the article?
 *
 * A null read time means "never measured", which is not evidence of thinness —
 * treat it as full and leave it alone rather than fetching the world.
 */
export function isExcerptLength(readTimeSeconds: number | null | undefined): boolean {
  if (typeof readTimeSeconds !== 'number') return false;
  return readTimeSeconds < EXCERPT_READ_SECONDS;
}

/**
 * Should this edition be queued to fetch its real article?
 *
 * Both conditions matter. Without `sourceUrl` there is nowhere to go, and a
 * short body with no link is simply a short edition — a legitimate thing that
 * must not be parked at `PENDING` and left without a read time forever.
 *
 * Lives here, beside the threshold, rather than in `article-extract/` — it is
 * imported by the feed seeding path, which runs in the **API** process, and
 * `hydrate-service.ts` pulls in Readability and the net guard. A one-line pure
 * predicate should not drag a DOM parser into the request path.
 */
export function shouldHydrate(issue: {
  readTimeSeconds: number | null;
  sourceUrl: string | null;
  kind: NewsletterIssueKind;
}): boolean {
  // Only a syndicated edition can be an excerpt of something else.
  //
  // `sourceUrl` alone is not the right test, and shipping it as one caused a
  // real regression: a WEB_CLIP also carries a `sourceUrl`, and its stored body
  // is *already* the article — Readability ran in the user's browser at clip
  // time. Re-fetching that URL reproduces roughly the same text, so hydration
  // returned `no-improvement`, settled the row at `EXCERPT_ONLY`, and the card
  // stopped showing the clip's perfectly correct read time and started saying
  // "Link" instead. Measured in production: 21 of 28 swept rows came back
  // `no-improvement`, which is the signature of re-extracting something we had
  // already extracted.
  //
  // SHARED is excluded for the same reason once removed — it copies another
  // row's `htmlStorageKey`, so it is exactly as complete as its original.
  if (issue.kind !== NewsletterIssueKind.NEWSLETTER) return false;
  return Boolean(issue.sourceUrl) && isExcerptLength(issue.readTimeSeconds);
}

export interface CapabilityInput {
  /** Measured feed richness. UNKNOWN means "not probed", not "no feed". */
  feedState: FeedState;
  /**
   * A recipe that could run for this publication — the domain-scoped one if it
   * exists, else the platform one. Null when nothing matches, which is the
   * common case (~74% of the catalog has no handler).
   */
  recipe: {
    /** A disabled recipe is treated as absent: an off switch must actually be off. */
    enabled: boolean;
    /** CAPTCHA, payment, publisher-side auth — no unattended run finishes it. */
    requiresHuman: boolean;
    /**
     * Has a probe subscription actually produced mail for this recipe?
     *
     * Absent or false means the recipe is a guess. We will still *try* it, but
     * the state we promise a reader must not be stronger than the evidence —
     * see rule 5. Optional so existing callers keep compiling; treated as
     * unverified when omitted, which is the safe direction.
     */
    verified?: boolean;
  } | null;
  /** The publication charges money, so the assisted handoff must state a price. */
  paid?: boolean;
  /**
   * Is there a page we could open for the reader, with their address ready?
   *
   * This is what makes `ASSISTED` reachable without a recipe, and it closes a
   * gap between what this file promises and what it did. The header says
   * "there is no dead end… every publication with a recipe is at worst
   * ASSISTED" — but `signup_recipes` is **empty in every environment** (no
   * migration or script has ever inserted a row), so `recipe` was always null
   * and every one of the 237 catalogued publications derived `NEEDS_RECIPE`.
   * Measured on production: all 21 source rows sit there.
   *
   * A recipe is how *we* finish a signup unattended. A signup URL is how a
   * *reader* finishes one. The second needs nothing from us but a link and
   * their alias, which is exactly what `ASSISTED` describes — so requiring a
   * recipe before admitting a route exists was never right.
   */
  hasSignupUrl?: boolean;
}

/**
 * The facts a `NewsletterSource` row contributes to the derivation.
 *
 * A row shape rather than loose booleans, so adding a source-derived input is a
 * change in one function instead of at every call site.
 */
export interface SourceCapabilityFacts {
  signupUrl: string | null;
  paid: boolean;
}

/**
 * Derive from a source row. **Production callers should use this, not
 * `deriveServiceState` directly.**
 *
 * `paid` and `hasSignupUrl` are optional on `CapabilityInput`, which is right
 * for the rule tests — they vary one axis at a time and should not have to
 * restate the others — and wrong for production, where omitting either silently
 * changes the answer and the compiler says nothing.
 *
 * That is not hypothetical. `backfill-capability.ts` passed only `feedState`
 * and `recipe`; since `signup_recipes` is empty in every environment the recipe
 * is always null, so every row without a full feed derived `NEEDS_RECIPE` —
 * "there is nothing this reader can do" — including rows whose signup page we
 * hold and could open for them. Running it would have marked the catalogue
 * routeless and reverted what the live path had just recorded.
 */
export function serviceStateForSource(input: {
  feedState: FeedState;
  recipe: CapabilityInput['recipe'];
  source: SourceCapabilityFacts;
}): ServiceState {
  return deriveServiceState({
    feedState: input.feedState,
    recipe: input.recipe,
    hasSignupUrl: Boolean(input.source.signupUrl),
    paid: input.source.paid,
  });
}

/**
 * Order matters, and it is not arbitrary:
 *
 * 1. **A full-text feed wins outright.** If we can already read everything, there
 *    is no reason to hand a publisher an address — this mirrors the existing
 *    `recordOnly = deliverableIssues > 0` short-circuit in subscription-manager,
 *    which is why a Substack subscribe never attempts a signup today.
 * 2. **MANUAL before NEEDS_RECIPE.** A publication behind a CAPTCHA is not
 *    backlog: no amount of engineering removes it, so it must not sit in a queue
 *    that implies someone could build it away.
 * 3. **A thin feed is not "served".** THIN means the reader gets a headline and a
 *    link — measured at a median under 90 seconds of reading. Treating that as
 *    served is how half the catalog looked fine while delivering nothing useful.
 * 4. **UNKNOWN is not NONE.** An unprobed publication falls through to
 *    NEEDS_RECIPE only when it also has no recipe; with a working recipe it is
 *    SERVED_BY_SIGNUP regardless, because the signup does not depend on the feed.
 * 5. **An unverified recipe promises the handoff, not the signup.** Until a
 *    probe subscription has produced real mail, a recipe is a guess. We still
 *    run it — it may well work — but the state a reader is shown is ASSISTED,
 *    because claiming SERVED_BY_SIGNUP on an unproven recipe is how one silent
 *    failure becomes one per publication. The existing Substack handler already
 *    treats 2xx as success and has never been observed delivering an edition;
 *    this rule is what stops a generic extractor inheriting that and
 *    multiplying it.
 *
 * 6. **A signup URL is a route even with no recipe.** A recipe is how *we*
 *    finish a signup unattended; a signup URL is how a *reader* finishes one.
 *    Requiring the first before admitting the second exists made `NEEDS_RECIPE`
 *    the answer for the entire catalog, because `signup_recipes` has never been
 *    seeded in any environment.
 *
 * Note what is deliberately absent: there is no dead end. Every publication we
 * can either serve or open a page for is at worst ASSISTED — a page opening
 * with the reader's address ready and a box to tick. `NEEDS_RECIPE` now means
 * what it says: no feed, no recipe, and nowhere to send them.
 */
export function deriveServiceState(input: CapabilityInput): ServiceState {
  if (input.feedState === 'FULL') return 'SERVED_BY_FEED';

  const recipe = input.recipe?.enabled ? input.recipe : null;
  if (!recipe) {
    // No recipe, but a page the reader can finish themselves. That is a route,
    // and it is the one `ASSISTED` was written for: "we open the publisher's
    // page with their alias ready and they tick a box. Ten seconds, not a dead
    // end." Nothing about that needs a recipe.
    if (input.hasSignupUrl) return input.paid ? 'ASSISTED_PAID' : 'ASSISTED';
    // Nothing at all: no feed worth reading, no recipe, nowhere to send them.
    // This is the only honest dead end, and it is the backlog.
    return 'NEEDS_RECIPE';
  }

  // A human finishes it: CAPTCHA, payment, publisher-side auth.
  if (recipe.requiresHuman) return input.paid ? 'ASSISTED_PAID' : 'ASSISTED';

  // Proven by mail arriving at a probe address.
  if (recipe.verified) return 'SERVED_BY_SIGNUP';

  // Derived but unproven: try it, promise only the handoff.
  return input.paid ? 'ASSISTED_PAID' : 'ASSISTED';
}

/**
 * Does this publication currently give a reader anything worth having?
 *
 * Deliberately not `serviceState !== 'NEEDS_RECIPE'`: ASSISTED is also "not
 * served" from the reader's point of view — someone has to go and tick a box —
 * it just is not *our* backlog. The two questions have different answers and
 * callers keep conflating them. Use `hasPathForReader` for "is there anything
 * they can do".
 */
export function isServed(state: ServiceState): boolean {
  return state === 'SERVED_BY_FEED' || state === 'SERVED_BY_SIGNUP';
}

/**
 * Is there anything at all a reader can do here?
 *
 * True for every state except `NEEDS_RECIPE`, which is transient and means only
 * that derivation has not run. Nothing in the catalog is permanently
 * unsupported: the floor is a page opening with their address ready.
 */
export function hasPathForReader(state: ServiceState): boolean {
  return state !== 'NEEDS_RECIPE';
}
