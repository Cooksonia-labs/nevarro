# First-run quick guide + onboarding re-entry

**Status: Open** — web shipped and verified live in both themes; mobile parity and a
couple of deliberate scope cuts remain.

Branch: `feat/first-run-quick-guide` (off `origin/main` @ `2ca87e0`).

## Why

A new account finished onboarding and landed on the reading Home with no explanation of
the product. The whole surface sits behind an icon-only 68px rail, so eight spaces
(Intelligence, Assistant, Library, Stacks, Discover, Newsletters & spend, Settings) were
discoverable only by hovering glyphs one at a time.

Two real bugs surfaced while building it:

1. **Abandoned first-run stranded the user permanently.** `user.onboardingStep` was
   written but **never read anywhere in `apps/web`**. Closing the tab mid-signup meant
   never picking interests, never getting the welcome issue, and landing on a cold empty
   Home forever. (CLAUDE.md claimed an inbox redirect existed; it did not — now corrected.)
2. **The Home empty state ejected you from the shell** — `<Link to="/recommendations">`
   where its sibling "Find more" correctly stayed in-shell.

## What shipped

- `components/common/IntroWalkthrough.tsx` — walkthrough chrome extracted from
  `StacksIntro`, which now composes it. `StacksIntro.test.tsx` passes **unchanged** (9/9),
  which is what pins the refactor.
- `components/home/HomeGuide.tsx` — four beats; the rail miniature reads its labels from
  `spaces.tsx` so it can't drift. `lib/home/guide-seen.ts` gates it once per browser
  (fails closed), replayable from the account menu **and** ⌘K.
- Onboarding re-entry gate in `HomeShell` + the two writes that make it safe: `finish()`
  now **awaits** the step mutation, and `useUpdateOnboardingStep` `setQueryData`s the new
  step before invalidating. Without both, finishing onboarding bounced straight back.
- `ONBOARDING_COMPLETE_STEP` exported from `@nevarro/api-client` instead of a local literal.
- `e2e-a11y/auth.setup.ts` now **completes** onboarding — it previously stopped at
  `/onboarding`, which with the new gate would have left every `/home` axe audit silently
  scanning the onboarding page instead.

## Verified

- `pnpm --filter @nevarro/web test` — 744 passed, 2 skipped, 0 failures.
- `pnpm typecheck` (whole monorepo), `pnpm lint`, `pnpm format:check` — all green.
- **Live browser run against a real API + DB** (fresh signups, ports 3021/5191): guide
  fires once on first landing, does not return after reload, both replay paths work, all
  four beats screenshotted and eyeballed in light **and** dark. Abandoned-onboarding case
  bounces `/home` → `/onboarding` and then completes without looping.
- Two new visual baselines (`home-guide-{light,dark}`), generated on a **temp config
  pinned to a free port** — the committed visual config has `reuseExistingServer` on
  :5173, which another session owned and which serves different code.

## Mobile: deliberately not ported (2026-08-14)

**The guide is not going to mobile, and "parity" is the wrong frame for it.**
Beat 2 — the reason the guide exists — names the eight-space rail. Mobile has a
two-tab bar (Inbox, Settings) and no Home, no Discover, no spend view, no dark
mode. Beats 1, 3 and 4 describe surfaces that likewise don't exist there. A
faithful port would describe an app the user doesn't have; an honest mobile
guide is a different feature about the inbox, the reader and swipes, and that is
a product decision, not a port.

The bar is also higher than the component: the web version shipped with a
120-line unit test, an axe pass over every beat in both themes, and two visual
baselines. Mobile has no test runner, is eslint- and prettier-ignored, and had
no CI job at all.

**What was done instead**, because it was the real damage:

- **Mobile signups never received a welcome issue.** Crossing
  `ONBOARDING_COMPLETE_STEP` is the only path that seeds one
  (`services/onboarding-service.ts` → `ensureWelcomeIssue`), and the Expo signup
  screen went straight to `/(app)` without ever setting the step. So every
  mobile-only account landed on a permanently empty inbox. The `/onboarding`
  bounce this PR's gate introduced was the _visible_ symptom sitting on top of
  that, and the lesser half of it. Fixed in `app/(auth)/signup.tsx`.
- **`apps/api/tests/db/onboarding-welcome-issue.test.ts`** — there were no
  onboarding-service tests at all, which is why this went unnoticed. Pins both
  halves: a fresh signup has zero welcome issues, completing seeds exactly one,
  it's idempotent, and an intermediate step seeds nothing.
- **Mobile is now in the typecheck gate.** `pnpm typecheck` is
  `pnpm -r run typecheck`, so adding the script to `apps/mobile/package.json`
  was the whole change — the existing CI job picks it up. Still no lint and no
  tests there, but a compile error can no longer reach main.

Tradeoff worth stating: a mobile signup now gets no interest picker on web, and
interests are the largest single contributor to the content score in
`hybrid-ranker.ts`. Taken deliberately — losing the picker is soft and
recoverable from Settings; never receiving the welcome issue is hard, and it was
live. **A mobile interest picker is the real fix and is the open item.**

## Not done

- **A mobile interest picker.** Would let mobile complete onboarding properly
  rather than declaring it complete. The right next step for that app.
- **The four-beat guide on mobile** — see above; needs the product surface first.
- **No re-show on a new device.** The flag is per-browser localStorage, not per-account,
  so the same user gets the guide again on a second machine. Deliberate (matches the
  Stacks intro); a `User.guideSeenAt` column would fix it if that ever matters.
- **The guide is not translated.** Copy is inline English; public i18n covers marketing
  surfaces only, and no authed surface is localised yet.
- **`test:visual` is still 15/42 red on `main`** for unrelated stale baselines
  (`visual-baselines-stale.md`) — untouched here on purpose.
