/**
 * Two tiers: Free and Pro.
 *
 * The key is `paid`, not `pro`, on purpose — it maps one-to-one onto the
 * `UserPlan` enum and onto `createCheckoutSession({ plan: 'PAID' })`, so the
 * display rename never has to be reversed to talk to the server. "Pro" is a
 * display string and lives only in `PRICING_COPY` and `lib/plan.ts`.
 *
 * A third per-seat tier was cut. Nothing about it is left here.
 */
export type PlanId = 'free' | 'paid';

/**
 * Structural plan data — identical in every language.
 *
 * There is no `to` field: the CTA is a link for a visitor and a checkout
 * mutation for a signed-in user, which a static route string can't express.
 * See `usePlanActions` in `PlanCards.tsx`.
 */
export const PLAN_PRICING: Record<PlanId, { monthly: number; annual: number; featured?: boolean }> =
  {
    free: { monthly: 0, annual: 0 },
    paid: { monthly: 19, annual: 16, featured: true },
  };

/**
 * Percent saved by paying annually vs monthly, rounded to the nearest point.
 * All displayed discount figures derive from PLAN_PRICING through this — never
 * hard-code a percentage in copy, or a price change will silently drift it.
 */
export function annualDiscountPct({ monthly, annual }: { monthly: number; annual: number }) {
  return monthly > 0 ? Math.round((1 - annual / monthly) * 100) : 0;
}

/** The best annual discount across plans — what the cadence toggle advertises. */
export const MAX_ANNUAL_DISCOUNT_PCT = Math.max(
  ...Object.values(PLAN_PRICING).map(annualDiscountPct),
);

/**
 * Every row of the comparison matrix, in render order.
 *
 * Grouped by what the reader is trying to do — reading, then organising, then
 * discovering, then sharing, then money, then delivery, then AI — rather than
 * by tier. A tier-sorted list stopped being scannable once this passed a dozen
 * rows, and grouping by job lets someone find the one feature they came for.
 *
 * This array is the single source of truth for both row order and row identity:
 * `PricingCopy.features` and `FEATURE_GRID` are both keyed by `FeatureKey`, so
 * labels and entitlements cannot drift out of alignment the way two positional
 * arrays in two files could.
 */
export const FEATURE_KEYS = [
  // Reading
  'inbox',
  'reader',
  'library',
  'topPick',
  'listen',
  // Organising
  'stacks',
  'stacksShare',
  // Discovery
  'discovery',
  'recommendations',
  // Sharing
  'shareEditions',
  'extension',
  // Money & stats
  'spend',
  'stats',
  'costPerRead',
  'cancelCandidates',
  'heatmap',
  'csvExport',
  // Delivery
  'unsubscribe',
  'pushNotifications',
  'digest',
  // AI
  'ask',
  'summaries',
  'insights',
  'stackReview',
] as const;

export type FeatureKey = (typeof FEATURE_KEYS)[number];

/**
 * What one plan gets for one feature.
 *
 * `true` renders a check, `false` an em dash, `'soon'` the localized
 * "coming soon" label, and `'unlimited'` or a number a metered allowance.
 */
export type FeatureCell = boolean | 'soon' | 'unlimited' | number;

/**
 * Which plan includes each feature.
 *
 * Three rows were removed with the per-seat tier: two of them ("Shared
 * subscriptions", "Per-seat spend rollups") *were* that tier, and the third
 * ("Editorial picks") is a staff tool gated on `isAdmin` that was never a
 * customer entitlement.
 *
 * Several rows say `'soon'` in both columns. They are honest rather than
 * persuasive — a digest that has never sent, three AI surfaces that render
 * nothing without `ANTHROPIC_API_KEY`, and a reading-aloud feature withdrawn
 * behind a flag would otherwise be sold as working. Deliberately not a count:
 * the figure was "four" while a fifth row qualified for the same treatment.
 *
 * Discovery is shared on purpose: nothing gates it, and onboarding is *built*
 * on it, so a Free user meets discovery before they ever see this table.
 */
export const FEATURE_GRID: Record<FeatureKey, { free: FeatureCell; paid: FeatureCell }> = {
  inbox: { free: true, paid: true },
  reader: { free: true, paid: true },
  library: { free: true, paid: true },
  topPick: { free: true, paid: true },
  // Built, then withdrawn: every entry point for reading aloud is gated on
  // `READER_LISTEN_ENABLED` (`lib/reader/listen-flag.ts`), which is `false`
  // since 2026-10-09, so no account of any tier can reach it. `'soon'` for the
  // same reason the four rows below carry it — selling it as a Pro feature
  // priced a capability nobody can use, which is the one thing this table has
  // repeatedly been wrong about. Flip both cells back to `false`/`true` when
  // the flag returns.
  listen: { free: 'soon', paid: 'soon' },
  // Two stacks are genuinely free — the landing's "Start your first stack —
  // free" CTA depends on Free getting real ones, and one alone left no room to
  // sort. Pro lifts the cap rather than unlocking the feature.
  stacks: { free: 2, paid: 'unlimited' },
  stacksShare: { free: false, paid: true },
  discovery: { free: true, paid: true },
  recommendations: { free: true, paid: true },
  shareEditions: { free: true, paid: true },
  extension: { free: true, paid: true },
  spend: { free: true, paid: true },
  stats: { free: true, paid: true },
  costPerRead: { free: false, paid: true },
  cancelCandidates: { free: false, paid: true },
  heatmap: { free: false, paid: true },
  csvExport: { free: false, paid: true },
  unsubscribe: { free: false, paid: true },
  pushNotifications: { free: false, paid: true },
  digest: { free: 'soon', paid: 'soon' },
  ask: { free: 'soon', paid: 'soon' },
  summaries: { free: 'soon', paid: 'soon' },
  insights: { free: false, paid: 'soon' },
  stackReview: { free: false, paid: 'soon' },
};
