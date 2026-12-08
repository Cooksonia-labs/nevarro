import type { UserPlanTier } from '@nevarro/api-client';
import { useOptionalAuth } from './use-auth.js';

export interface PlanState {
  /** The effective tier. Treat `GROUP` (a cut tier) as Pro. */
  plan: UserPlanTier;
  isPro: boolean;
  isFree: boolean;
  /** When an open referral credit lapses, if there is one. */
  creditUntil: Date | null;
}

const SIGNED_OUT: PlanState = {
  plan: 'FREE',
  isPro: false,
  isFree: true,
  creditUntil: null,
};

/**
 * The current account's plan, derived from `/auth/me`.
 *
 * Falls back to the signed-out shape with no provider and no user, so public
 * marketing pages can render plan-aware CTAs without an `AuthProvider`.
 *
 * There is no payment provider during beta, so a tier only ever comes from the
 * `plan` column or an open referral credit — the subscription status and
 * renewal date that used to live here had no source once Stripe was removed,
 * and a field that is always null reads as "not renewing" rather than "not
 * applicable".
 */
export function usePlan(): PlanState {
  const auth = useOptionalAuth();
  const user = auth?.user;
  if (!user) return SIGNED_OUT;
  return {
    plan: user.plan,
    isPro: user.plan !== 'FREE',
    isFree: user.plan === 'FREE',
    creditUntil: user.paidUntil ? new Date(user.paidUntil) : null,
  };
}
