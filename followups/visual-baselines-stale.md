# Visual regression baselines are broadly stale on `main`

**Status: Open** — measured 2026-08-01. Not blocking: `test:visual` is
deliberately **not run in CI** (baselines are darwin-specific), so nothing is red
today. But the suite currently can't tell a real regression from accumulated
drift, which is the only job it has.

## The numbers

Run on an isolated port against `main` @ `6fc38dc` (42 baselines, 42 tests):

| Run                                        | Failures    |
| ------------------------------------------ | ----------- |
| `main` as-is, **before** any of my changes | **15 / 42** |
| with the `font-serif` fix applied          | **17 / 42** |

So **15 were already stale**, and the serif fix accounts for exactly 2 more
(`terms · desktop · light` and `terms · desktop · dark`).

Failing before my change: `home command palette light`; `landing` ×4;
`not-found · mobile` ×2; `pricing · mobile` ×2; `privacy` ×4; `terms · mobile` ×2.

## Why they're stale (at least two independent causes)

The `terms · desktop · light` diff shows both at once:

1. **Content drift that predates the serif fix.** The stored baseline still reads
   `hello@flimsi.app`; the page now renders `hello@nevarroapp.com` — i.e. the
   baseline predates the Nevarro rename (#196). The landing failures are almost
   certainly the #298 / #299 landing rework in the same way.
2. **The `font-serif` fix.** Long-form prose (Terms, Privacy) now renders in
   Source Serif 4 as the type system always intended, instead of silently falling
   back to the sans UI face. See the root cause in
   `packages/ui/src/typography.ts` — an unquoted CSS identifier can't start with
   a digit, so `Source Serif 4 Variable` invalidated the whole declaration.

## Why they weren't regenerated in that pass

`test:visual:update` rewrites **every** PNG. With 15 baselines already wrong for
reasons nobody has reviewed, a blanket regeneration silently blesses all of it —
including content changes from other people's merged work. That's the opposite of
what a regression suite is for, and it's a bigger decision than a typography fix
should be allowed to make on its own.

## How to resolve

Do it as a deliberate pass, not a side effect:

1. Kill / avoid any other dev server first. `playwright.visual.config.ts` sets
   `reuseExistingServer: true` on `:5173`, so a parallel session's server (very
   likely on this machine) gets screenshotted into the baselines instead of your
   branch. Copy the config to a temp one on a free port with
   `reuseExistingServer: false` — see `project_flimsi_visual_baseline_regen_traps`.
2. Run the suite and **look at each `*-diff.png`** before accepting it. Each
   should be explainable by a specific merged PR.
3. `test:visual:update`, then `git checkout --` any PNG whose diff you could not
   explain, and re-run.
4. Consider whether the public-screens baselines are worth keeping at all: they
   are full-page shots of pages that change often, which is why they rot fastest.
   The home/inbox fixture shots are much more stable and have caught real bugs.

## Update 2026-08-03 — `/pricing` baselines now knowingly outdated

PR #323 rewrote the pricing feature matrix from 9 rows to 25, added two new cell
states (a metered `1 / Unlimited` and a "Coming soon"), reordered the rows
thematically, and dropped the table's `min-w-[420px]` so all three columns fit at
390px. All four `pricing-*` baselines are therefore stale **by intent** now, on
top of the two (`pricing · mobile` ×2) that were already failing before it.

Deliberately not regenerated in that PR, for the reason in step 3 above: the only
way to update them is `test:visual:update`, which rewrites every PNG, and
`git checkout --`-ing 38 unrelated files to keep 4 is exactly the "side effect"
this file argues against. The page was verified by eyeballing rendered PNGs in
light and dark at 1280px and 390px, plus axe (18 passed) and the Lighthouse a11y
gate, rather than by pixel diff.

When the deliberate pass above happens, the four pricing shots should be
regenerated first — they are the ones whose current diff is fully explainable.
