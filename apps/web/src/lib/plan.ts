import { ApiError, type UserPlanTier } from '@nevarro/api-client';

/**
 * Display names for the stored tiers.
 *
 * The product sells two plans, Free and Pro. `PAID` is Pro — the enum value and
 * the Stripe price id keep their original names so nothing about billing had to
 * be renamed or migrated. `GROUP` is a cut tier that no longer has a card, a
 * price or any entitlements of its own; any account still carrying it is
 * treated as Pro rather than shown a plan that no longer exists.
 *
 * This map is the *only* place the rename lives. Don't hard-code "Pro".
 */
export const PLAN_LABEL: Record<UserPlanTier, string> = {
  FREE: 'Free',
  PAID: 'Pro',
  GROUP: 'Pro',
};

/** Query param carrying a plan choice from pricing into signup: `/signup?plan=pro`. */
export const PRO_PLAN_PARAM = 'pro';

/**
 * Whether a failed request was refused for want of a paid plan.
 *
 * Only ever true while `PLAN_ENFORCEMENT` is on server-side, which it is not
 * yet — so the branches this guards are unreachable in normal running and have
 * to be covered by tests that fabricate the error.
 */
export function isUpgradeRequired(err: unknown): boolean {
  if (!(err instanceof ApiError) || err.status !== 403) return false;
  return (err.body as { error?: string } | null | undefined)?.error === 'upgrade_required';
}

/**
 * The allowance a metered 403 was refused against, or `null` if it wasn't one.
 *
 * `POST /stacks` sends `limit` alongside `upgrade_required` so the prompt can
 * name the number without the client hard-coding it and drifting when the cap
 * changes server-side.
 */
export function planLimitFromError(err: unknown): number | null {
  if (!isUpgradeRequired(err)) return null;
  const limit = (err as ApiError).body as { limit?: unknown } | null | undefined;
  return typeof limit?.limit === 'number' ? limit.limit : null;
}
