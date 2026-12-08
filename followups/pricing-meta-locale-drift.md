# PRICING_META still promises a Pro upgrade in 19 locales

**Status: Open** — found 2026-09-08 while pre-rendering `/pricing`.

## What is wrong

`PRICING_META` in `apps/web/src/pages/marketing/pricing.copy.ts` carries a
description per locale. The `en` one used to read:

> Nevarro is free for one inbox. Upgrade to Pro for cost-per-read graphs, cancel
> candidates and reading stats. Compare every feature side by side.

Two problems with that under `BETA`:

- **"Upgrade to Pro" is not possible.** There is no payment provider. This page's
  own `PlanCards.tsx` deliberately drops the "Try Pro free for 14 days" CTA for
  exactly this reason — a button whose only outcome is a failure "reads as a
  bait" — and the beta notice rendered directly above the cards says "Everything
  on this page is free today."
- **"free for one inbox" describes a cap nobody enforces.** `PLAN_ENFORCEMENT`
  in `apps/api/src/config.ts` is pinned to `false` and cannot be turned on.

`en` was fixed when `/pricing` became the first pre-rendered route, because
pre-rendering promotes the description from something only a JS-executing
crawler saw into the served HTML — i.e. into the search result.

**The other 19 locales still carry the old claim.** They are still applied
client-side by `usePageMeta`, so a French or Japanese visitor's tab and social
preview still say it.

## Why it was not fixed here

Nineteen locales is a bulk i18n edit, and doing it by hand in a PR about
pre-rendering mechanics is how a translation gets mangled without anyone
noticing. It also wants a decision first (below) so the work is done once.

## The decision to make first

`PRICING_META` is a static object read at module scope, so unlike the page body
it cannot branch on `BETA`. Either:

1. **One description true in both states** (what `en` now does — no price, no
   "free", no upgrade invitation). Cheapest, survives the flag flip untouched.
2. **Make the meta BETA-aware**, mirroring how `Pricing.tsx` swaps `BETA_COPY`
   in. More faithful, but adds a branch to something the pre-renderer reads at
   build time — the pre-rendered file would then be pinned to whichever side of
   the flag the build ran on, which needs saying out loud in the Caddyfile
   comment.

Option 1 unless someone wants the beta framing in search results.

## Safe-resume sequence

1. Pick option 1 or 2 above.
2. Parse `PRICING_META` and regenerate all 20 entries rather than hand-editing
   19 — see `memory: bulk i18n copy edits`.
3. Re-run `pnpm --filter @nevarro/web test tests/pricing-i18n.test.tsx`.
4. If more routes are pre-rendered by then, re-run the build and diff the
   emitted `<meta name="description">` for each.

## Related

The same audit applies to any other `META` dictionary the moment its route is
pre-rendered. `sections.copy.ts` and the rest of the dormant paid copy carry
"14-day free trial" and "no credit card required", both false today, both
currently suppressed at render time by `BETA` — a `META` object has no such
suppression.
