/**
 * The subscribe state machine, and the only thing the reader is ever shown.
 *
 * A reader taps Subscribe and nothing further is asked of them. Everything below
 * is the worker's business; the reader sees **three** words.
 *
 * ## Why a new enum rather than extending ProvisionState
 *
 * `ProvisionState` (PENDING | VERIFICATION_REQUIRED | ACTIVE | FAILED |
 * CANCELLED) is read across routes, the web client, the digest and the
 * capability record. Widening it to ten values would make every one of those
 * switch on states they have no opinion about, and `VERIFICATION_REQUIRED`
 * carries a meaning this design deletes — it used to mean "the reader must go
 * and finish this", which is exactly what no longer happens.
 *
 * So `SubscribeState` is the single source of truth and `ProvisionState` becomes
 * a *derived projection* for existing consumers (`toProvisionState`). One value
 * is written, one is derived from it; they cannot disagree.
 *
 * ## The reader projection is deliberately lossy
 *
 * `toReaderState` collapses ten states into three. That is not a simplification
 * to be undone later — the internal states exist so the *worker* can be precise,
 * and leaking them would put the reader back in the loop this design removes.
 * A test asserts the projection's range is exactly three values.
 */

/** Where a subscription actually is. Internal; never rendered. */
export type SubscribeState =
  /** The tap landed and a job was enqueued. */
  | 'REQUESTED'
  /** Working out which rung and recipe apply. */
  | 'RESOLVING'
  /** A signup is being submitted, by API, form post or browser. */
  | 'SUBMITTING'
  /** Submitted; waiting on the publisher's confirmation mail. */
  | 'AWAITING_CONFIRMATION'
  /** A confirmation arrived and its link is being followed. */
  | 'CONFIRMING'
  /** Confirmed, waiting for a real edition. Only an edition proves delivery. */
  | 'VERIFYING'
  /** An edition arrived. The only success state. */
  | 'ACTIVE'
  /** A rung failed; dropping to the next one down and trying again. */
  | 'RUNG_DOWN'
  /** No honest automation finishes this one — a CAPTCHA widget, or a paywall. */
  | 'NEEDS_HUMAN'
  /** Was ACTIVE, stopped delivering. The sweeper re-derives from the top. */
  | 'LAPSED'
  /** The reader unsubscribed. Terminal. */
  | 'CANCELLED';

/** Exactly what a reader may see. Three values, forever. */
export type ReaderState = 'Connecting' | 'Subscribed' | 'Needs you';

/**
 * Legal transitions. A table rather than scattered `if`s, because "how did this
 * subscription get here" is a question worth being able to answer from one
 * place — and because an illegal transition should be a caught bug, not a
 * silently corrupted row.
 */
const TRANSITIONS: Record<SubscribeState, readonly SubscribeState[]> = {
  REQUESTED: ['RESOLVING', 'NEEDS_HUMAN', 'CANCELLED'],
  RESOLVING: ['SUBMITTING', 'RUNG_DOWN', 'NEEDS_HUMAN', 'CANCELLED'],
  SUBMITTING: ['AWAITING_CONFIRMATION', 'VERIFYING', 'RUNG_DOWN', 'NEEDS_HUMAN', 'CANCELLED'],
  // A publisher that does not double opt-in goes straight to VERIFYING: there is
  // no confirmation to wait for, but an edition is still required.
  AWAITING_CONFIRMATION: ['CONFIRMING', 'VERIFYING', 'RUNG_DOWN', 'LAPSED', 'CANCELLED'],
  CONFIRMING: ['VERIFYING', 'RUNG_DOWN', 'NEEDS_HUMAN', 'CANCELLED'],
  // VERIFYING never goes to NEEDS_HUMAN: the signup worked, we are waiting on
  // the publisher's schedule. Waiting is not a problem a human can solve.
  VERIFYING: ['ACTIVE', 'LAPSED', 'CANCELLED'],
  ACTIVE: ['LAPSED', 'CANCELLED'],
  RUNG_DOWN: ['RESOLVING', 'SUBMITTING', 'NEEDS_HUMAN', 'CANCELLED'],
  NEEDS_HUMAN: ['RESOLVING', 'ACTIVE', 'CANCELLED'],
  LAPSED: ['RESOLVING', 'CANCELLED'],
  CANCELLED: [],
};

/** Every state reachable in one step. The transition table, read-only. */
export function legalNextStates(from: SubscribeState): readonly SubscribeState[] {
  return TRANSITIONS[from];
}

export function canTransition(from: SubscribeState, to: SubscribeState): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Every state that is not terminal — i.e. the worker still owes an outcome. */
export function isSettled(state: SubscribeState): boolean {
  return state === 'ACTIVE' || state === 'CANCELLED' || state === 'NEEDS_HUMAN';
}

/**
 * What the reader sees. Ten states in, three out.
 *
 * `LAPSED` reads as Connecting on purpose: the sweeper re-derives it from the
 * top of the ladder, so work is genuinely in progress. If re-derivation runs out
 * of rungs the state moves to `NEEDS_HUMAN`, and only then does the reader see
 * anything change. Showing "Needs you" the moment delivery stops would ask the
 * reader to act on something they cannot act on.
 */
export function toReaderState(state: SubscribeState): ReaderState {
  switch (state) {
    case 'ACTIVE':
      return 'Subscribed';
    case 'NEEDS_HUMAN':
      return 'Needs you';
    default:
      return 'Connecting';
  }
}

/**
 * Projection for consumers that still read `ProvisionState`.
 *
 * Deliberately never returns `VERIFICATION_REQUIRED`. That value meant "the
 * reader must go and finish this at the publisher", and under one-click
 * subscribe that never happens — a row needing a human is the operator's
 * problem, and to the old enum it looks like ordinary pending work.
 */
export type LegacyProvisionState = 'PENDING' | 'ACTIVE' | 'FAILED' | 'CANCELLED';

export function toProvisionState(state: SubscribeState): LegacyProvisionState {
  switch (state) {
    case 'ACTIVE':
      return 'ACTIVE';
    case 'CANCELLED':
      return 'CANCELLED';
    case 'NEEDS_HUMAN':
      return 'FAILED';
    default:
      return 'PENDING';
  }
}

/** A recorded transition. Every one is persisted with a reason. */
export interface TransitionRecord {
  from: SubscribeState;
  to: SubscribeState;
  reason: string;
  at: Date;
}

export class IllegalTransitionError extends Error {
  constructor(
    readonly from: SubscribeState,
    readonly to: SubscribeState,
  ) {
    super(`illegal subscribe transition ${from} -> ${to}`);
    this.name = 'IllegalTransitionError';
  }
}

/**
 * Build a transition record, refusing illegal ones.
 *
 * Throws rather than returning null: an illegal transition means the caller's
 * model of the world is wrong, and writing the row anyway would bake that
 * mistake into the audit trail that exists to explain it.
 */
export function transition(
  from: SubscribeState,
  to: SubscribeState,
  reason: string,
  now: Date,
): TransitionRecord {
  if (!canTransition(from, to)) throw new IllegalTransitionError(from, to);
  if (!reason.trim()) throw new Error('a transition must carry a reason');
  return { from, to, reason, at: now };
}

export const ALL_SUBSCRIBE_STATES: readonly SubscribeState[] = Object.keys(
  TRANSITIONS,
) as SubscribeState[];
