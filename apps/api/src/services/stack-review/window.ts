/**
 * Review windows — pure date bucketing.
 *
 * A review covers a fixed 7-day window anchored to **UTC Monday midnight**, not
 * a rolling "last 7 days from now". That's deliberate: the window boundary is
 * the cache key, so a rolling window would mean every request generated a fresh
 * review. Bucketing means the first view of a stack in a given week generates
 * once and every later view that week is free.
 *
 * UTC (rather than the user's timezone) keeps one row per stack per week instead
 * of one per stack per timezone, and the panel labels itself with a real
 * `generatedAt` timestamp so nobody has to infer the boundary.
 *
 * `now` is always injected — never read the clock in here, so tests stay
 * deterministic.
 */

export const WINDOW_DAYS = 7;

const MS_PER_DAY = 24 * 60 * 60 * 1000;
export const WINDOW_MS = WINDOW_DAYS * MS_PER_DAY;

/**
 * Start of the window containing `now`: the most recent UTC Monday at 00:00:00.
 *
 * `getUTCDay()` is 0 for Sunday, so the shift to Monday is `(day + 6) % 7` —
 * Sunday lands 6 days after its Monday, not 1 day before the next one.
 */
export function currentWindowStart(now: Date): Date {
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const daysSinceMonday = (now.getUTCDay() + 6) % 7;
  return new Date(midnight - daysSinceMonday * MS_PER_DAY);
}

/** Start of the window immediately before `windowStart` — the trend baseline. */
export function previousWindowStart(windowStart: Date): Date {
  return new Date(windowStart.getTime() - WINDOW_MS);
}

/** Exclusive end of the window starting at `windowStart`. */
export function windowEnd(windowStart: Date): Date {
  return new Date(windowStart.getTime() + WINDOW_MS);
}
