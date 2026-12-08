# Repo-health sweep — 2026-06-03

**Status: Largely Resolved.** Branch `chore/rebrand-assets-and-loose-ends`.
A "fix all loose ends" pass that took every automated gate green.

## Fixed (all verified green)

- **Rebrand raster assets** — regenerated apple-touch-icon, og-image, all mobile
  icons (icon/adaptive/favicon/splash), and the 3 extension manifest icons from
  the blue/green mark (`scripts/gen-brand-assets.mjs`, sharp). `share-og.ts` +
  `app.json` backgrounds recolored to slate.
- **`pnpm typecheck` green (was red):** `postinstall: prisma generate` on the api
  (stale client → missing-model errors); `packages/email` switched to the
  `react-jsx` runtime (classic `jsxFactory:"h"` broke under React 19 types).
- **`pnpm build` green (was red):** the extension manifest referenced icons that
  didn't exist → `vite build` ENOENT. Generated them.
- **API routes bug:** `routes/stats.ts` (`GET /stats`, `POST /recommendations/
:id/dismiss`, `POST /subscriptions`) and `routes/subscriptions.ts`
  (`GET /subscriptions`) were defined but **never registered** in `buildServer`
  — those endpoints 404'd in the real app. Wired them in.
- **API tests green (135 pass / 1 skip, was ~7 files failing):** route fix above
  - `fileParallelism:false` (16 files shared one Postgres DB and raced).
- **E2e:** `auth-flow.spec.ts` rewired for the onboarding redirect + "Sign out".
- **Brand easter egg (requested):** type `flimsi` + Ctrl+Shift+? → /dev/components.

Gates now: lint · typecheck · build · format · web (155) · api (135) · e2e — all green.

## Still open (need a human, a decision, or are cosmetic)

- **Migration drift (cosmetic):** `prisma migrate diff` vs `schema.prisma` shows a
  pgvector index Prisma can't model (benign) and a `user_id` FK the migrations
  don't create. Doesn't block `migrate deploy` or any test; only `migrate dev`
  drift-detection would notice. Left as-is to avoid guessing the relation.
- **Task 4.14 manual gates:** VoiceOver/NVDA screen-reader passes and the
  design-QA 1–5 subjective scores (`docs/design/qa-4.14.md`) — human-only.
- **Authed Lighthouse (≥95)** + authed visual baselines + `/issue/:id` &
  `/admin/editorial` axe — the authed axe sweep covers 8 routes today.
- **v1.0 tag:** intentionally NOT tagged. The 4.14 spec ties v1.0 to the manual
  screen-reader + design-QA passes above, which are unverified — tagging now
  would be premature. Tag once those clear.
- **Older `followups/` entries** (phases 2–4 paused tasks, injection incidents,
  design decisions) need user input; not auto-closable.
