import type { UserPlan } from '@prisma/client';

/**
 * A user's effective plan tier, accounting for the referral credit window.
 *
 * Paid access is normally driven by Stripe via `user.plan`. A referral credit
 * (`paidUntil`) grants a temporary PAID tier to an otherwise-FREE account while
 * the window is open. A real Stripe subscription (PAID/GROUP) always wins — the
 * credit only ever upgrades FREE, never downgrades a paying user.
 */
export function effectivePlan(user: { plan: UserPlan; paidUntil: Date | null }): UserPlan {
  if (user.plan !== 'FREE') return user.plan;
  if (user.paidUntil && user.paidUntil.getTime() > Date.now()) return 'PAID';
  return 'FREE';
}
