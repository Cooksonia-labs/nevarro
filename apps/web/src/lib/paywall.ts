/**
 * The paywall switch.
 *
 * Nevarro is free and open source: every feature is open to every account,
 * whether it runs on nevarroapp.com or on someone's own server. This constant is
 * what keeps it that way on the client — every place that used to withhold a
 * feature from a Free account (CSV export, cost-per-read, the Pro chips, the
 * upgrade link, the plan cards on /pricing) reads it, and with it `false` none
 * of them withholds anything.
 *
 * It is deliberately separate from `BETA` (`lib/beta.ts`). The beta flag used to
 * double as the paywall switch, which meant that ending the beta would have
 * quietly turned the paywall back on. Now the two are independent: `BETA` only
 * decides whether the app wears a beta mark; `PAYWALL` alone decides whether a
 * plan can lock a feature.
 *
 * The plan plumbing stays in the tree, dormant — `usePlan`, `PlanCards`,
 * `UpgradePanel`, the pricing copy, and server-side `requirePlan` /
 * `stackLimitFor` (which `PLAN_ENFORCEMENT`, pinned `false` in
 * `apps/api/src/config.ts`, keeps as no-ops). Turning a paywall on is a
 * product decision that needs both halves flipped and a billing provider wired;
 * it is not something a self-hosted instance should ever do by accident.
 *
 * Typed `: boolean` on purpose — without it TypeScript narrows to the literal
 * `false`, marks every `PAYWALL &&` branch unreachable, and lint starts deleting
 * the plumbing this flag exists to keep.
 */
export const PAYWALL: boolean = false;

/**
 * Where the source code lives.
 *
 * AGPL-3.0 §13 requires a network service running this code to offer its users
 * the corresponding source. The public footer and the account menu both link
 * here. A fork that runs its own modified instance must point this at its own
 * repository.
 */
export const SOURCE_REPO_URL = 'https://github.com/Cooksonia-labs/nevarro';
