/**
 * Which stalled subscribes may be handed back to the ladder.
 *
 * Pure, and deliberately in `src/` rather than beside its one caller in
 * `scripts/`: `apps/api/tsconfig.json` includes only `src/**`, so a predicate
 * living in a script is neither typechecked nor reachable from a test. This one
 * decides whether to submit a form to a real publisher, which is not a decision
 * to leave unchecked.
 *
 * The rule it enforces is narrow on purpose. `workers/index.ts` refuses to arm a
 * sweeper because a timer would run the signup ladder against publishers with
 * nobody having tapped anything, and that reasoning is right. Every row this
 * admits has an explicit prior tap — a `Subscription` row exists only because a
 * reader created one — so it finishes work already asked for.
 */
import { isTerminalSubscribeState } from './confirmation-detector.js';

/**
 * The only states it is safe to re-enqueue from. An **allowlist**, so a state
 * added to the ladder later fails closed rather than being silently re-submitted.
 *
 * - `REQUESTED` — enqueued and never picked up. The stalled case this exists for.
 * - `RUNG_DOWN` — the ladder gave up short of a terminal verdict; the state enum
 *   documents it as re-derivable.
 *
 * A denylist got this wrong first. It omitted `VERIFYING`, which is the one
 * legal predecessor of `ACTIVE` — the form has already gone in and we are
 * waiting on delivery. Run against production that denylist selected **13**
 * `VERIFYING` rows and would have submitted each to a real publisher a second
 * time, breaking the worker's "may not submit twice" rule. Caught by running
 * the selection against live data before shipping, not by review.
 */
export const REQUEUEABLE_SUBSCRIBE_STATES = new Set(['REQUESTED', 'RUNG_DOWN']);

/** Past this many prior failures a row stops being worth another publisher hit. */
export const MAX_SUBSCRIBE_FAILURES = 3;

export interface RequeueCandidate {
  subscribeState: string | null;
  subscribeFailures: number | null;
  source: {
    signupUrl: string | null;
    paid: boolean;
    serviceState: string | null;
  } | null;
}

/** `null` when the row may be re-enqueued; otherwise why it was skipped. */
export function requeueRefusal(row: RequeueCandidate): string | null {
  // Covers ACTIVE / LAPSED / NEEDS_HUMAN / CANCELLED and a null state, reusing
  // the confirmation detector's list rather than a second copy that can drift.
  if (isTerminalSubscribeState(row.subscribeState)) {
    return `terminal (${row.subscribeState ?? 'null'})`;
  }
  if (!REQUEUEABLE_SUBSCRIBE_STATES.has(row.subscribeState ?? '')) {
    return `in flight (${row.subscribeState}) — would re-submit`;
  }
  if (!row.source) return 'no source row';
  // The worker refuses a paid source before it opens a browser; not enqueuing
  // one keeps that decision visible on this side too.
  if (row.source.paid) return 'paid — only the reader can authorise payment';
  if (!row.source.signupUrl) return 'no signup URL — nothing to submit';
  // A working feed already delivers, and publisher signup is suppressed for
  // these by design (`recordOnly`), so a job would be noise.
  if (row.source.serviceState === 'SERVED_BY_FEED') return 'served by feed — no signup needed';
  if ((row.subscribeFailures ?? 0) >= MAX_SUBSCRIBE_FAILURES) {
    return `${row.subscribeFailures} prior failures`;
  }
  return null;
}

/** What to do about a job id the queue may already be holding. */
export type JobDisposition = 'add' | 'replace' | 'skip';

/**
 * Decide whether a re-enqueue may reuse a job id.
 *
 * **This exists because "Enqueued 10" was a lie.** The requeue script adds under
 * `subscribeJobId(userId, sourceId)` so BullMQ dedupes a row already in flight —
 * which is right, and is what keeps the worker's "may not submit twice" rule
 * true if the script runs twice. But BullMQ retains *completed* jobs, and it
 * dedupes against those too: `add()` with an id that finished hours ago returns
 * the old job and queues nothing, silently. The second production run
 * (2026-09-07) hit exactly this — all 11 ids from the first run were still in
 * the completed set, so the script would have reported enqueuing 10 while
 * enqueuing none, and the operator would have read the *previous* run's
 * outcomes as if they were new.
 *
 * So: a finished job is history and may be replaced (the real audit trail is
 * `SubscriptionEvent`, not the queue). An unfinished one is a live claim on the
 * publisher and must be left alone. An id nobody holds is simply added.
 *
 * `null` means no job exists. Anything not known to be finished is treated as
 * in flight — fail closed, because the cost of guessing wrong is submitting a
 * form to a real publisher twice.
 */
export function jobDisposition(existingState: string | null): JobDisposition {
  if (existingState === null) return 'add';
  if (existingState === 'completed' || existingState === 'failed') return 'replace';
  return 'skip';
}
