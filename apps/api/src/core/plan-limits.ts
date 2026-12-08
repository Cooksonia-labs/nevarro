import type { UserPlan } from '@prisma/client';
import type { Config } from '../config.js';
import { effectivePlan } from './effective-plan.js';

/**
 * Metered allowances, as opposed to the all-or-nothing gates in `plan-guard.ts`.
 *
 * `requirePlan` answers "may this account touch this route at all"; some features
 * are better sold as a cap than as a lock. Stacks is the first: the landing page
 * invites visitors to "start your first stack — free", and the pricing matrix
 * reads `2 / Unlimited`, so Free has to genuinely get them.
 *
 * Honours `PLAN_ENFORCEMENT` exactly the way `requirePlan` does — while the flag
 * is off every limit is lifted, so this can ship and be exercised before Stripe
 * is live without stranding anyone behind a checkout that 503s.
 */

/** How many stacks a Free account may own. */
export const FREE_STACK_LIMIT = 2;

/** Thrown when a create would exceed the caller's allowance. */
export class PlanLimitReachedError extends Error {
  constructor(readonly limit: number) {
    super('plan limit reached');
    this.name = 'PlanLimitReachedError';
  }
}

/**
 * The caller's stack allowance, or `null` for unlimited.
 *
 * Gates on the *effective* plan, so an open referral credit window lifts the cap
 * the same way it unlocks a Pro route.
 */
export function stackLimitFor(
  config: Config,
  user: { plan: UserPlan; paidUntil: Date | null },
): number | null {
  if (!config.PLAN_ENFORCEMENT) return null;
  return effectivePlan(user) === 'FREE' ? FREE_STACK_LIMIT : null;
}
