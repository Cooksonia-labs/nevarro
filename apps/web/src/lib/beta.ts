/**
 * The public-beta switch.
 *
 * While this is on, Nevarro is free for everyone and says so: the paywall is
 * suppressed, the price disappears from the public pages, and the app wears a
 * permanent beta mark. Ending the beta is flipping this one constant — the
 * pricing copy (20 locales), the plan cards, and the whole Stripe path stay in
 * the tree, dormant, rather than being deleted and rebuilt later.
 *
 * A module constant rather than a `VITE_*` env var on purpose. There's no
 * client feature-flag system here, `import.meta.env` is untyped in this app
 * (no `vite-env.d.ts`), and a new env var would have to be threaded through
 * `vite.config.ts`, `vitest.config.ts`, CI, and the Dockerfile to buy exactly
 * nothing — the value is the same in every environment.
 *
 * Typed `: boolean` deliberately. Without it TypeScript narrows to the literal
 * `true`, marks every `!BETA` branch unreachable, and lint starts deleting the
 * code we're keeping for the other side of the flag.
 */
export const BETA: boolean = true;

/**
 * Server-side plan gating (`PLAN_ENFORCEMENT`) is already off by default and
 * production refuses to boot with it on and no Stripe key, so the API needs no
 * beta-specific change. The two client-only gates — CSV export and
 * cost-per-read — are the ones that actually withhold a feature today, and they
 * read `BETA` directly.
 */
export const BETA_BANNER_DISMISS_KEY = 'nevarro:beta-banner-seen';
