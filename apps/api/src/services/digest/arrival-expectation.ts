/**
 * When has the day's mail actually arrived?
 *
 * The daily digest can fire early — as soon as the editions a reader expects
 * today have landed — instead of always waiting for a fixed clock time. That
 * needs a definition of "expected", and nothing in the schema records a
 * publication's cadence: `NewsletterSender.frequency` exists but is a dead
 * column with no writer and no reader.
 *
 * So expectation is *derived* from arrivals, and derived conservatively. Two
 * rules do most of the work:
 *
 *   1. **Too little history means no expectation, never a guess.** A sender
 *      with fewer than `minArrivals` in the window is ignored entirely. One
 *      observation is not a cadence, and inventing one from it would hold a
 *      reader's digest for mail that was never coming.
 *
 *   2. **An expectation can only ever delay the digest until the deadline.**
 *      A publisher who skips a day leaves its sender outstanding, the early
 *      condition stays false, and the 22:30 backstop fires exactly as it would
 *      have anyway. Nothing here can prevent a digest — the worst a wrong
 *      expectation does is fail to make one early.
 *
 * Cadence is a **median inter-arrival gap** rather than a weekday model. It is
 * one number, it needs no calendar reasoning, and it handles daily, weekday-only
 * and weekly publications with the same arithmetic — a weekly sender simply has
 * a ~168h gap and is not outstanding on the six days it is not due.
 *
 * Everything here is pure. The database work lives in `digest-service.ts`.
 */

export interface CadenceOptions {
  /** How far back to look for arrivals. */
  historyDays: number;
  /** Below this many arrivals in the window, the sender has no expectation. */
  minArrivals: number;
  /**
   * How far past the median gap a sender may drift before it counts as
   * outstanding. Above 1 the digest waits longer before firing early; it never
   * affects the deadline.
   */
  tolerance: number;
}

export const DEFAULT_CADENCE: CadenceOptions = {
  historyDays: 28,
  minArrivals: 4,
  tolerance: 1,
};

export interface SenderCadence {
  senderId: string;
  /** Median time between consecutive arrivals, in milliseconds. */
  medianGapMs: number;
  lastArrivalAt: Date;
  /** Number of arrivals the median was computed from. */
  samples: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function median(sorted: number[]): number {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * The cadence of one sender, or `null` when there is not enough history to
 * claim one.
 *
 * `arrivals` may be in any order and may contain timestamps outside the window;
 * both are filtered here so callers cannot get it subtly wrong.
 */
export function senderCadence(
  senderId: string,
  arrivals: readonly Date[],
  now: Date,
  opts: CadenceOptions = DEFAULT_CADENCE,
): SenderCadence | null {
  const cutoff = now.getTime() - opts.historyDays * DAY_MS;
  const times = arrivals
    .map((d) => d.getTime())
    .filter((t) => t >= cutoff && t <= now.getTime())
    .sort((a, b) => a - b);

  // Fewer than two arrivals yields no gap at all, so `minArrivals` below 2 would
  // still produce nothing to take a median of.
  if (times.length < Math.max(opts.minArrivals, 2)) return null;

  const gaps: number[] = [];
  for (let i = 1; i < times.length; i++) gaps.push(times[i]! - times[i - 1]!);
  gaps.sort((a, b) => a - b);

  return {
    senderId,
    medianGapMs: median(gaps),
    lastArrivalAt: new Date(times[times.length - 1]!),
    samples: times.length,
  };
}

/**
 * Is this sender late for its next edition?
 *
 * "Outstanding" means the reader is still waiting on it, which is what holds the
 * digest back from firing early.
 */
export function isOutstanding(
  cadence: SenderCadence,
  now: Date,
  opts: CadenceOptions = DEFAULT_CADENCE,
): boolean {
  const elapsed = now.getTime() - cadence.lastArrivalAt.getTime();
  return elapsed >= cadence.medianGapMs * opts.tolerance;
}

export interface ReadinessInput {
  /** One entry per subscribed sender; `null` means no expectation. */
  cadences: readonly (SenderCadence | null)[];
  /** Editions that arrived within the reader's current local day. */
  arrivedToday: number;
}

export interface Readiness {
  ready: boolean;
  /** Why, in a form worth putting in a log line. */
  reason: 'no-expectations' | 'nothing-arrived-today' | 'awaiting-senders' | 'all-arrived';
  outstanding: string[];
}

/**
 * Whether the day's expected editions have all landed.
 *
 * Three refusals before it can say yes, and the first two matter more than the
 * third:
 *
 *   - **No sender has an expectation** → not ready. Otherwise "every expecting
 *     sender has arrived" is vacuously true for a reader with no history, and
 *     their digest would fire at 00:01 every day.
 *   - **Nothing has arrived today** → not ready. An early digest is worth
 *     sending because there is something in it; firing on an empty day is just
 *     moving the deadline earlier.
 *   - Any expecting sender still outstanding → not ready, until the deadline
 *     fires it regardless.
 */
export function expectedEditionsHaveArrived(
  input: ReadinessInput,
  now: Date,
  opts: CadenceOptions = DEFAULT_CADENCE,
): Readiness {
  const known = input.cadences.filter((c): c is SenderCadence => c !== null);
  if (known.length === 0) return { ready: false, reason: 'no-expectations', outstanding: [] };
  if (input.arrivedToday === 0) {
    return { ready: false, reason: 'nothing-arrived-today', outstanding: [] };
  }

  const outstanding = known.filter((c) => isOutstanding(c, now, opts)).map((c) => c.senderId);
  if (outstanding.length > 0) return { ready: false, reason: 'awaiting-senders', outstanding };

  return { ready: true, reason: 'all-arrived', outstanding: [] };
}
