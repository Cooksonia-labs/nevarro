/**
 * The subscribe rate guard, shared by every route that creates a subscription.
 *
 * **The sharing is the point.** Two routes now subscribe — `/sources/:id/subscribe`
 * and `/subscriptions/subscribe` — and each building its own limiter would give a
 * caller the sum of both budgets, quietly doubling a ceiling that exists to bound
 * outbound egress (a subscribe triggers a feed fetch and a provider-signup call).
 * One module-level instance means the limit is the limit however you arrive.
 *
 * Both ceilings are enforced together and defend different things:
 *   - burst (in-process, resets on deploy) — hammering;
 *   - daily (counted in Postgres) — slow-drip abuse that outlives a restart.
 */
import type { PrismaClient } from '@prisma/client';
import type { Config } from '../../config.js';
import {
  createFixedWindowLimiter,
  startOfUtcDay,
  type FixedWindowLimiter,
} from '../../utils/fixed-window.js';

let shared: { limiter: FixedWindowLimiter; perMinute: number } | null = null;

/**
 * The process-wide burst limiter. Created on first use; later callers get the
 * same instance even if they pass a different limit, which only happens in tests
 * that build several servers — and a test asserting a *shared* ceiling is better
 * served by the shared instance than by a fresh one per server.
 */
export function subscribeBurstLimiter(perMinute: number): FixedWindowLimiter {
  shared ??= { limiter: createFixedWindowLimiter(perMinute, 60), perMinute };
  return shared.limiter;
}

/** Test-only: drop the shared limiter so a suite starts from a clean window. */
export function resetSubscribeBurstLimiter(): void {
  shared = null;
}

export type SubscribeRejection =
  | { kind: 'burst'; message: string }
  | { kind: 'daily'; message: string };

/**
 * Both ceilings, in order. Returns null when the subscribe may proceed.
 *
 * The two messages read differently on purpose. A burst rejection is transient
 * and nothing was lost — it should not alarm someone mid-onboarding. A daily
 * rejection is a hard stop, so it names the number and when it lifts; the old
 * copy ("Daily subscribe limit reached.") gave neither, which made a working
 * limit read as a malfunction.
 */
export async function checkSubscribeAllowed(
  prisma: PrismaClient,
  config: Config,
  userId: string,
): Promise<SubscribeRejection | null> {
  if (!subscribeBurstLimiter(config.SUBSCRIBE_BURST_PER_MINUTE).allow(userId)) {
    return { kind: 'burst', message: 'Adding those a bit fast — give it a moment and carry on.' };
  }

  const usedToday = await prisma.subscription.count({
    where: { userId, createdAt: { gte: startOfUtcDay() } },
  });
  if (usedToday >= config.SUBSCRIBE_DAILY_LIMIT) {
    return {
      kind: 'daily',
      message: `You've added ${config.SUBSCRIBE_DAILY_LIMIT} newsletters today — that's the daily limit. It resets at midnight UTC.`,
    };
  }
  return null;
}
