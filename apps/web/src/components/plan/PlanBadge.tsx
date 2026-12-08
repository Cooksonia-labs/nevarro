import { usePlan } from '@nevarro/hooks';
import { PAYWALL } from '../../lib/paywall';
import { PLAN_LABEL } from '../../lib/plan';

/**
 * The audited pill: an `--n-50` label on the `--accent` fill.
 *
 * Hoisted and exported so the account-menu badge, the chrome chip, and the beta
 * chip can't drift. Never `text-white` here — `--n-50` flips per theme, and
 * that's the reason this pair clears AA in dark mode as well as light.
 */
export const ACCENT_PILL =
  'inline-flex items-center rounded bg-[color:var(--accent)] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[color:var(--n-50)]';

/**
 * The account's tier, shown under the email in the account menu.
 *
 * Pro gets a filled accent pill; Free gets plain muted text and no pill. Free
 * shouldn't shout — Pro is the elevated state, and an unpaid account doesn't
 * need a badge drawing attention to itself.
 *
 * The filled pill reuses accent-on-n-50, the pair the pricing card's "Most
 * picked" badge already uses and the contrast audit already clears. A *tinted*
 * accent-on-n-100 pill would miss AA; where this repo wants tinted status it
 * uses a coloured dot beside plain text instead (see the feedback section).
 *
 * Reads the plan itself rather than taking it as a prop: both account menus
 * take plain display props, and threading plan state through them would mean
 * touching every caller for a label.
 */
export function PlanBadge({ className = '' }: { className?: string }) {
  const { plan, isPro } = usePlan();
  const label = PLAN_LABEL[plan];

  // Without a paywall there are no tiers to tell apart, so the account menu
  // shows no plan line at all rather than labelling everyone "Free".
  if (!PAYWALL) return null;

  if (!isPro) {
    return <span className={`text-xs text-[color:var(--text-muted)] ${className}`}>{label}</span>;
  }

  return <span className={`${ACCENT_PILL} ${className}`}>{label}</span>;
}

/**
 * The tier pill for app chrome — beside the mark in the `/inbox` header,
 * stacked under it on the Home rail.
 *
 * Renders *nothing* for Free. That's the one behaviour that differs from
 * `PlanBadge`, and it's why this is its own export rather than a `variant`
 * prop: in an account menu "Free" is useful context, but in the chrome it's an
 * unpaid badge nobody asked for. Absence is the Free state.
 *
 * `uppercase` is `text-transform`, so the DOM text — and with it the accessible
 * name — stays "Pro", not "PRO". Don't hard-code the literal either way;
 * `PLAN_LABEL` owns the mapping, and a legacy GROUP account is a Pro account.
 */
export function ProChip({ className = '' }: { className?: string }) {
  const { plan, isPro } = usePlan();
  const label = PLAN_LABEL[plan];
  // No paywall, no tiers: "Pro" means nothing while every feature is open to
  // everyone (and during the beta the chrome wears `<BetaChip>` in this slot).
  if (!PAYWALL) return null;
  // The label guard isn't belt-and-braces: a `/auth/me` payload missing `plan`
  // makes `isPro` true (`undefined !== 'FREE'`), which would paint an empty
  // accent pill into the chrome. Nothing beats no label.
  if (!isPro || !label) return null;

  return <span className={`${ACCENT_PILL} ${className}`}>{label}</span>;
}

/**
 * Whether to offer an upgrade entry point. False for anyone already on Pro,
 * including a Pro-by-referral-credit account — they have nothing to upgrade to.
 */
export function useShowUpgradeLink(): boolean {
  // `usePlan()` first, then the flag — an early `return` above a hook call is a
  // rules-of-hooks violation even when the condition is a module constant.
  const { isFree } = usePlan();
  // Nothing to upgrade to without a paywall — every feature is already open.
  if (!PAYWALL) return false;
  return isFree;
}
