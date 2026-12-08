/**
 * The only way `subscribeState` is ever written.
 *
 * `subscribe-state.ts` decides what is legal; this file makes it durable. The
 * split is deliberate — the rules are pure and exhaustively tested without a
 * database, and everything here is the boring part: read, validate, write both
 * columns and the audit row together.
 *
 * ## Why every write goes through one function
 *
 * Three things must move as a unit: `subscribeState`, the derived
 * `provisionState`, and the `SubscriptionEvent` explaining the move. Any code
 * that sets one of them directly can put the row into a state whose history
 * does not explain it, and the audit trail exists precisely for the moments
 * when the current value is the least informative thing about the row.
 *
 * So: `subscription.update({ data: { subscribeState } })` anywhere outside this
 * file is a bug. `tests/subscribe-state-store.test.ts` pins the invariant that
 * a transition writes all three or none.
 */

import type { Prisma, PrismaClient } from '@prisma/client';
import {
  IllegalTransitionError,
  canTransition,
  legalNextStates,
  toProvisionState,
  transition,
  type SubscribeState,
} from './subscribe-state.js';

export interface TransitionOptions {
  /** Why. Required — a blank one throws, in `transition()`. */
  reason: string;
  /** Which ladder rung produced this move, when a signup attempt did. */
  rung?: number;
  /**
   * Human-readable detail for the existing `provisionDetail` column, which the
   * current UI still renders. Omitted leaves the previous detail alone rather
   * than blanking it.
   */
  detail?: string;
  now?: Date;
}

export interface TransitionOutcome {
  applied: boolean;
  from: SubscribeState;
  to: SubscribeState;
}

/**
 * Move a subscription to `to`, or refuse.
 *
 * Read-then-`commitTransition`, which is the compare-and-set below. Use this
 * whenever the caller has no state of its own to compare against; use
 * `commitTransition` directly when it read the row earlier and wants that read
 * to be the precondition.
 */
export async function applyTransition(
  prisma: PrismaClient,
  subscriptionId: string,
  to: SubscribeState,
  opts: TransitionOptions,
): Promise<TransitionOutcome> {
  const current = await prisma.subscription.findUniqueOrThrow({
    where: { id: subscriptionId },
    select: { subscribeState: true },
  });
  return commitTransition(
    prisma,
    subscriptionId,
    current.subscribeState as SubscribeState,
    to,
    opts,
  );
}

/**
 * The write half: "move to `to`, but only if the row is still in `from`".
 *
 * Split out from `applyTransition` because `from` is the whole point. It is
 * what the caller *read*, and the gap between reading it and writing is the
 * race this guards — so a test has to be able to hand two callers the same
 * `from` to reproduce it. Racing two `applyTransition` calls does not: they
 * usually serialise, the second reads the new state, and the transition table
 * rejects it before the compare-and-set is ever consulted. That test passed
 * with the guard deleted, three runs out of three.
 *
 * Losing the compare-and-set is a normal outcome, not an error. It means
 * another worker already did this work, so the caller stops rather than
 * retries — retrying would duplicate a signup submission, the one side effect
 * in this system that reaches a third party and cannot be taken back.
 */
export async function commitTransition(
  prisma: PrismaClient,
  subscriptionId: string,
  from: SubscribeState,
  to: SubscribeState,
  opts: TransitionOptions,
): Promise<TransitionOutcome> {
  const now = opts.now ?? new Date();

  // Throws on an illegal move and on a blank reason. Both are caller bugs, and
  // writing the row anyway would bake the mistake into the audit trail that
  // exists to explain it. Checked before the transaction opens: there is no
  // reason to hold a row lock while deciding something purely local.
  const record = transition(from, to, opts.reason, now);

  return prisma.$transaction(async (tx) => {
    const updated = await tx.subscription.updateMany({
      // The compare-and-set: this row, still in the state the caller read.
      where: { id: subscriptionId, subscribeState: from },
      data: {
        subscribeState: to,
        subscribeStateAt: now,
        // Derived, never decided. Written in the same statement so the two
        // cannot drift even for the width of a transaction.
        provisionState: toProvisionState(to),
        provisionUpdatedAt: now,
        ...(opts.detail !== undefined ? { provisionDetail: opts.detail } : {}),
        ...failureCounterFor(to),
      },
    });
    if (updated.count === 0) return { applied: false, from, to };

    await tx.subscriptionEvent.create({
      data: {
        subscriptionId,
        fromState: record.from,
        toState: record.to,
        reason: record.reason,
        at: record.at,
        ...(opts.rung !== undefined ? { rung: opts.rung } : {}),
      },
    });

    return { applied: true, from, to };
  });
}

/**
 * The same move, but a refusal is data rather than an exception.
 *
 * For callers reacting to something they did not initiate — inbound mail, the
 * sweeper — where "that transition does not apply to this row any more" is an
 * ordinary answer. A confirmation email arriving for a subscription the reader
 * cancelled two minutes ago is not a bug in the mail handler.
 */
export async function tryTransition(
  prisma: PrismaClient,
  subscriptionId: string,
  to: SubscribeState,
  opts: TransitionOptions,
): Promise<TransitionOutcome | null> {
  try {
    return await applyTransition(prisma, subscriptionId, to, opts);
  } catch (err) {
    if (err instanceof IllegalTransitionError) return null;
    throw err;
  }
}

/** Whether `to` is reachable from the row's current state, without writing. */
export async function canMoveTo(
  prisma: Pick<PrismaClient, 'subscription'>,
  subscriptionId: string,
  to: SubscribeState,
): Promise<boolean> {
  const row = await prisma.subscription.findUnique({
    where: { id: subscriptionId },
    select: { subscribeState: true },
  });
  if (!row) return false;
  return canTransition(row.subscribeState as SubscribeState, to);
}

/** Read the audit trail, oldest first. Operator-facing; never sent to a reader. */
export async function subscriptionHistory(
  prisma: Pick<PrismaClient, 'subscriptionEvent'>,
  subscriptionId: string,
): Promise<Prisma.SubscriptionEventGetPayload<object>[]> {
  return prisma.subscriptionEvent.findMany({
    where: { subscriptionId },
    orderBy: { at: 'asc' },
  });
}

/**
 * How a transition moves the consecutive-failure counter.
 *
 * Entering `RUNG_DOWN` increments it; any move that represents real forward
 * progress resets it. The reset set is deliberately narrow — reaching
 * `RESOLVING` is not progress, it is the *start* of the attempt that may fail
 * again, and resetting there would make the counter measure nothing and the
 * backoff it feeds never grow.
 *
 * `NEEDS_HUMAN` neither increments nor resets: it is a settled state that the
 * sweeper does not re-enqueue, so the counter has nothing left to bound, and
 * clearing it would erase the history if a human later moves the row back.
 */
function failureCounterFor(to: SubscribeState): {
  subscribeFailures?: number | { increment: number };
} {
  if (to === 'RUNG_DOWN') return { subscribeFailures: { increment: 1 } };
  if (to === 'AWAITING_CONFIRMATION' || to === 'VERIFYING' || to === 'ACTIVE') {
    return { subscribeFailures: 0 };
  }
  return {};
}

/**
 * Advance a subscription to `target` along the shortest legal path.
 *
 * Exists because a single `tryTransition` to a distant state **silently does
 * nothing**: it is refused as illegal and returns null, which looks identical
 * to "already there". That bit immediately — a confirmation click tried to
 * write VERIFYING onto a row still at REQUESTED (the race is real; Platformer
 * confirmed in 39 seconds), the move was illegal, and nothing was recorded at
 * all. It was invisible until a bite check showed that writing ACTIVE instead
 * changed no test result, because neither value was ever written.
 *
 * Each intermediate step is recorded as its own event, so the trail says how
 * the row actually got there rather than teleporting it.
 */
export async function advanceTo(
  prisma: PrismaClient,
  subscriptionId: string,
  target: SubscribeState,
  opts: TransitionOptions,
): Promise<{ applied: boolean; path: SubscribeState[] }> {
  const current = await prisma.subscription.findUnique({
    where: { id: subscriptionId },
    select: { subscribeState: true },
  });
  if (!current) return { applied: false, path: [] };

  const from = current.subscribeState as SubscribeState;
  if (from === target) return { applied: true, path: [] };

  const path = shortestPath(from, target);
  if (!path) return { applied: false, path: [] };

  for (const step of path) {
    const res = await applyTransition(prisma, subscriptionId, step, {
      ...opts,
      reason: step === target ? opts.reason : `${opts.reason} (via ${step})`,
    });
    if (!res.applied) return { applied: false, path };
  }
  return { applied: true, path };
}

/** Breadth-first over the transition table. Small graph; clarity over cleverness. */
function shortestPath(from: SubscribeState, to: SubscribeState): SubscribeState[] | null {
  const queue: SubscribeState[][] = [[from]];
  const seen = new Set<SubscribeState>([from]);
  while (queue.length) {
    const route = queue.shift()!;
    const tail = route[route.length - 1]!;
    for (const next of legalNextStates(tail)) {
      if (seen.has(next)) continue;
      const extended = [...route, next];
      if (next === to) return extended.slice(1);
      seen.add(next);
      queue.push(extended);
    }
  }
  return null;
}
