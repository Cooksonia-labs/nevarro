# Landing + authed-app polish & bug sweep — 2026-07-18

**Status: Largely Resolved** — the one real bug found was fixed and merged
(**PR #247**, `06c68c6`). Remaining items are known gaps / environment notes,
listed below so a future session can pick them up.

Full sweep of the two surfaces after the recent merge burst (landing i18n across
~20 languages, the Ask assistant #242, the reading-Home settings/account-menu
restore #240, discover/onboarding/recommendations #236–#241). Both surfaces were
driven in a real browser across viewports, all 20 locales, and light/dark, plus
static review of the high-churn merged files. Baseline on `origin/main` was
green (typecheck after `prisma generate`, 353 web tests, prettier).

## Fixed + merged

- **Public marketing header overflowed horizontally on phones (all 20 languages).**
  Once the language `<select>` landed, the inline `PublicChrome` nav
  (Pricing · Privacy · Terms · Log in · Get Nevarro · selector) no longer fit
  beside the logo — the page spilled to ~519px in English, up to ~595px in
  verbose locales (Greek). Hit every marketing page at ≤390px.
  **Fix (PR #247):** responsive collapse under `sm` — logo + primary CTA + a
  compact globe/2-letter language control + a hamburger that reveals the rest;
  desktop nav unchanged. Verified 0 horizontal overflow across all 20 locales
  (menu closed + open), desktop intact, tests/typecheck/prettier green.

## Known gaps (not regressions — tracked, larger work)

- **Reading-Home mobile parity.** On phones the desktop icon rail persists and
  eats ~1/3 of a 390px viewport; the Home cards/action rows are cramped (no
  page-level overflow, so nothing is _broken_ — just not yet adapted). This is
  the mobile-parity item already tracked in
  [`reading-home-not-built.md`](reading-home-not-built.md); a proper mobile
  treatment (collapse/bottom-bar the rail) is the real fix. Left as-is here —
  it's a redesign, out of scope for a bug sweep.

- **Discover logo console 404s (cosmetic).** `NewsletterLogo` loads favicons
  from Google's favicon service; a couple of domains (e.g.
  `newsletter.bloomberg.com`, `netinterest.co`) 404 and fall back to initials —
  all logos still render. Noise only. Eliminating it (self-host/proxy favicons,
  or drop the network `<img>` for a pre-resolved asset) would also remove the
  per-render external request to Google. Minor; deferred.

## Environment note (not a code bug)

- **Ask 500 on a drifted local dev DB.** `POST /ask/conversations` 500s with
  Prisma `P2021: table public.ask_conversations does not exist` whenever the
  shared local dev DB is missing the #242 migration
  (`20260717200000_add_ask_conversations`). CI applies it on a fresh DB, so
  `main` is fine; the local shared DB had drifted. Fix locally with
  `pnpm --filter @nevarro/api exec prisma migrate deploy` (additive, applies the
  single pending migration). Applied during this sweep; Ask then worked — the
  keyless path correctly serves grounded retrieval + citations (full LLM answers
  need `ANTHROPIC_API_KEY`). Same recurring dev-DB-drift trap as the other
  Prisma follow-ups.

## Not bugs (verified working)

Home/inbox, Discover, Library, Newsletters & spend, Settings (all sections),
Ask (retrieval + citations), the reading view (chrome/rail/type-controls), and
the account-menu popover (portals correctly, no z-trap) all render and function
correctly, with zero mobile horizontal overflow across the authed app.
