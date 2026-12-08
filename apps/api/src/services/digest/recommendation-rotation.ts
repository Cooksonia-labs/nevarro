import { createHash } from 'node:crypto';

/**
 * Which of the ranked recommendations today's digest shows.
 *
 * ## Why this exists
 *
 * The footer used to be computed by a private popularity query in
 * `digest-service.ts` with no time component at all, so a reader got the same
 * three names every single day until their own subscription set changed. Three
 * slots that never move stop being read: by the end of the first week the block
 * is furniture, and the one place the email could introduce somebody to
 * something new is spent repeating itself.
 *
 * Ranking is now `buildRecommendations`' job. This module's only job is picking
 * *which slice of that ranking* a given send gets.
 *
 * ## Deterministic, and no RNG at all
 *
 * `buildDigestProps` has two callers — the worker that sends
 * (`digest-worker.ts`) and the live preview route a reader watches while
 * editing their digest settings — and a BullMQ retry re-renders a third time.
 * `Math.random()` here would mean the preview showed one footer while the mail
 * carried another, and that a retried send was a *different email*.
 *
 * Note what that determinism is and is not. Given the same pool, the same
 * (reader, local day) always yields the same three. It does **not** make the
 * preview byte-identical to the send in general: the pool itself is live data
 * (subscriptions, recent events, the nightly CF matrix). That was already true
 * of the issue list above it.
 */

/** Rows the email shows. */
export const ROTATION_WINDOW = 3;

/**
 * How many disjoint hands the pool is dealt into.
 *
 * **Derived, not picked.** Consecutive sends advance the hand by exactly the
 * number of days between them, so a repeat needs `hands` to divide that gap.
 * `UserDigestPreference.daysOfWeek` can express a gap of at most 7 (a
 * once-weekly reader), so any `hands > 7` makes a repeat arithmetically
 * impossible for every schedule the product allows. 8 is the smallest such
 * value.
 */
export const ROTATION_HANDS = 8;

/** How deep a ranked pool to ask the recommender for. */
export const ROTATION_POOL = ROTATION_WINDOW * ROTATION_HANDS;

/**
 * The reader's local calendar day, as a day number.
 *
 * **Built from the calendar date, deliberately not from
 * `startOfLocalDay(now, tz).getTime() / 86_400_000`.** That obvious version
 * collapses two consecutive local days into one index whenever local midnight
 * sits within an hour of a UTC day boundary and DST moves it across. Concrete
 * vector: in `Europe/London`, BST begins 2026-03-29, so local midnight on the
 * 29th is `2026-03-29T00:00Z` and local midnight on the 30th is
 * `2026-03-29T23:00Z` — both floor to the same number, and the reader gets the
 * same three recommendations two days running, once a year, in one of the
 * timezones most likely to hold real readers.
 *
 * `Date.UTC(y, m, d)` with no time component is always an exact multiple of
 * 86_400_000, so this increments by exactly one per local day with no DST
 * arithmetic anywhere.
 */
export function localDayNumber(now: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const at = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value);
  return Date.UTC(at('year'), at('month') - 1, at('day')) / 86_400_000;
}

/**
 * A stable 32-bit integer for a string.
 *
 * `createHash` because `node:crypto` is already how this codebase turns a
 * string into bytes, and a hand-rolled FNV/DJB2 would be an eighth idiom for no
 * gain. Note there is no seeded *RNG* here and none is needed — a dealt hand
 * needs a hash to an integer and a modulo, not a shuffle.
 */
export function stableSeed(value: string): number {
  return createHash('sha256').update(value).digest().readUInt32BE(0);
}

/**
 * Deals `pool` into `ROTATION_HANDS` disjoint hands and returns the one this
 * reader-day lands on.
 *
 * **Dealt, not a sliding window.** Two shapes were rejected:
 *
 * - A contiguous slice (`pool.slice(3h, 3h+3)`) makes one day's email the
 *   ranker's three best and another day's its three worst. Striding instead —
 *   hand `h` takes ranks `h`, `h + hands`, `h + 2·hands` — gives every send one
 *   top-tier, one middling and one deep pick, so variety costs no quality.
 * - Hashing the *date* into an offset per slot, rather than advancing a hand by
 *   the day number, makes consecutive days independent — which sounds better
 *   and is worse: independent draws collide, so some fraction of days would
 *   repeat a name for no reason the reader can see. Advancing by the day number
 *   makes consecutive sends disjoint by construction.
 *
 * The reader's `userId` sets the phase, so two readers on the same day are not
 * handed the same slice of their own (different) rankings in lockstep.
 *
 * Thin pools degrade honestly rather than pretending to rotate: a pool no
 * larger than the window is returned whole, and the caller renders fewer rows
 * (the template hides the block entirely on an empty list). Between those,
 * `hands` is `floor(pool.length / window)` and a repeat becomes possible again
 * for send gaps it divides — the `ROTATION_POOL` above is sized so a healthy
 * install never sits there.
 */
export function rotatingHand<T>(
  pool: readonly T[],
  args: { seed: number; dayNumber: number; window?: number },
): T[] {
  const window = args.window ?? ROTATION_WINDOW;
  if (window <= 0 || pool.length === 0) return [];
  if (pool.length <= window) return [...pool];

  const hands = Math.floor(pool.length / window);
  // `((n % m) + m) % m`, not `n % m`: `dayNumber` is negative for a pre-1970
  // instant and a negative hand would index off the front of the pool.
  const hand = (((args.seed + args.dayNumber) % hands) + hands) % hands;
  // Highest index is `(hands - 1) + (window - 1) * hands = window * hands - 1`,
  // and `window * hands <= pool.length`, so every read is in range.
  return Array.from({ length: window }, (_, slot) => pool[hand + slot * hands]!);
}
