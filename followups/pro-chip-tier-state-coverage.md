# Pro chip — no automated coverage of the _Pro_ state outside jsdom

**Status: Open** — shipped in PR #331 (`phase-8/17-pro-chip-in-chrome`). Unit coverage is
complete; the gap is browser-level (visual + a11y), and it is not blocking.

## What shipped

`ProChip` (`apps/web/src/components/plan/PlanBadge.tsx`) renders the tier pill in the app
chrome — stacked under the mark on the `/home` rail, beside the mark in the `/inbox` header.
Free renders nothing.

## The gap

**Every browser-level suite exercises the Free state only**, so the chip is invisible to all
of them. Both entry points are Free by construction, and neither is a bug to fix in passing:

- **Visual** — `apps/web/e2e-visual/home.spec.ts` drives `/dev/home-fixtures`, whose fixture
  (`apps/web/src/pages/DevHomeFixtures.tsx`) renders `HomeRail` with no API and no
  `storageState`. `usePlan()` returns its signed-out shape → `isPro: false` → no chip. This is
  _why_ the four `home-*.png` baselines stayed byte-identical, which was the point — but it
  means no baseline shows the chip.
- **A11y** — `apps/web/e2e-a11y/axe-authed.spec.ts` gets its session from `auth.setup.ts`,
  which **signs up a brand-new user**. New accounts are `FREE`. The suite passing proves no
  regression; it proves nothing about the chip.

So the accent-fill pill's contrast is enforced only by `packages/ui/src/contrast.ts` (which
audits the token _pair_, not this rendered element) — not by axe on a real page.

## What was done instead

Verified by hand, once, in a throwaway harness (temp route + a forced-Pro flag, both removed
before commit): rendered both surfaces at 2× in light and dark, read computed styles back, and
looked at the PNGs.

- light: `bg rgb(0,82,217)` / `color rgb(248,250,252)` — `--accent` on `--n-50`
- dark: `bg rgb(110,168,255)` / `color rgb(11,18,32)` — the token flips, so the label goes
  near-black. `text-white` here would have failed AA, which is the whole reason for `--n-50`.
- rail geometry: chip spans x 16.3 → 50.7 inside the 68px column, 4px under the 42px mark.

That's a point-in-time check. Nothing re-runs it.

## Safe resume

Add a plan override to the dev fixture — `/dev/home-fixtures?pro=1` feeding an explicit prop
(don't reach for a real `AuthProvider`; the fixture deliberately runs API-less). Then:

1. New visual test + **new snapshot names** (`home-canvas-pro-{light,dark}.png`). Additive —
   do not regenerate the existing four, and note that `test:visual` is 13/42 red on `main`
   already, see [`visual-baselines-stale.md`](visual-baselines-stale.md).
2. Point one `axe-authed` case at the `?pro=1` fixture so the accent fill is checked by axe on
   a real page in both themes.

Neither needs the API or the DB.

## Also not done (deliberate, not oversight)

- Marketing / login / share chrome, `apps/mobile`, `apps/extension` — the chip is authed-web only.
- The chip is static text, not a link to billing. Making it interactive would need a tooltip
  and a focus target in the rail, which the current a11y rationale explicitly rejects.
