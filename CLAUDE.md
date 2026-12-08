# CLAUDE.md

Source of truth for Claude Code working in this repo. Read fully at the start of every session.

---

## Project: Nevarro

Nevarro is a newsletter management app with three pillars:

1. **Newsletter inbox** — users subscribe in-app and read routed newsletters in a focused,
   distraction-free interface. Each account owns a delivery address
   (`u-xxxxx@in.nevarroapp.com`) that backs email ingestion. It lives on
   `accounts`/`account_addresses` (not on `User`), can be rotated with a grace window, and is
   never re-issued. Per-subscription **plus-aliases** (`u-xxxxx+<slug>@…`) hang off it on
   `Subscription.ingestAddress`.

   **A reader is shown their own alias, and only their own** (`SourceSubscriptionStatus.ingestAddress`,
   returned by the two owner-scoped subscription-status routes and rendered in the subscribe
   modal). **This is a decision, not drift — do not "restore" the old rule.** This line used to
   read "never shown in the UI", and PR #437 reversed it deliberately: the product invariant is
   that every user has their own address, and a reader cannot sign up at a publisher with an
   address they were never given. Withholding it meant the honest `VERIFICATION_REQUIRED`
   handoff opened the publisher's signup form supplying nothing, so readers typed their personal
   inbox and the edition never reached Nevarro at all. Reasoning, measurements and the rejected
   alternatives: [`followups/new-user-content-path.md`](followups/new-user-content-path.md).

   What did **not** change, and must not: no reader ever sees another reader's address; the bare
   account address is still surfaced nowhere; and an address grants no read access to anything —
   authorization for an edition is `deliveredToUserId` plus a subscription, never possession of
   an address. `tests/subscription-email-privacy.test.ts` and
   `tests/alias-handed-to-owner.test.ts` hold those; `tests/sealed-box-isolation.test.js` owns
   the general invariant. Email forwarding is still not a user-facing pathway — the alias is
   offered for **publisher signup**, not as an address to forward mail to.

2. **Cost intelligence** — surface what the user actually pays across paid newsletters and
   suggest cancellations for low-engagement subscriptions.
3. **Reading habits** — track open rates, streaks, time-on-issue, and categories to make
   the inbox a tool for attention, not a landfill.

**The marketing site no longer sells pillar 2, and that is deliberate — do not "fix" it back.**
As of 2026-09-11 Nevarro is positioned publicly as **a newsletter reader and discovery app**;
paid newsletters are a subset of what it handles, not the pitch. The homepage title, hero,
section 8, the comparison table, the personas, the footer tagline on every public page, the
Organization JSON-LD and the share/stack OG cards were all repositioned around _discover and
read newsletters worth your time_.

The three pillars above still describe **the product**, which is unchanged: `MoneySpace.tsx`,
`/subscriptions`, cost-per-read, cancel candidates and the savings milestone all ship exactly
as before, and the comparison table on the landing page still lists them as capabilities. What
changed is only what the site leads with. So this file and the marketing copy now disagree on
emphasis on purpose — if you find yourself "restoring" spend language to the landing page
because CLAUDE.md mentions it, stop: that is the divergence, not drift.

Two things that were **kept** while removing the positioning, for the same reason in both
cases — they are facts, not claims about what Nevarro is for:

- the `Paid` badge on a search result (`try-search.tsx`, 20 translations, backed by
  `NewsletterSearchResult.paid`) marks whether a _publication_ charges;
- the cited Substack figures in `problem.substack` ("8.4 million paid subscriptions",
  "$510 million") are a cited fact about the newsletter market, and `SOURCES.substack` plus
  the uncited-source test depend on the paragraph staying.

`/quiz` is still a newsletter-**spend** estimator end to end and is deliberately untouched —
repositioning it is a product decision, not a copy edit.

Phase 1 is foundations only: monorepo scaffold, Fastify + Postgres + Prisma, auth, an inbound
webhook stub, a React shell, dev tooling, and CI. **No newsletter logic yet.** See
[`docs/PHASE_1.md`](docs/PHASE_1.md) for the full plan and the explicit "not in Phase 1" list.

---

## Open source

Nevarro is **AGPL-3.0** ([`LICENSE`](LICENSE)). Contributor-facing docs: [`README.md`](README.md),
[`CONTRIBUTING.md`](CONTRIBUTING.md), [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md),
[`docs/SELF-HOSTING.md`](docs/SELF-HOSTING.md), [`SECURITY.md`](SECURITY.md).

- **Every feature is free, and that is enforced in one place per side.** Client:
  `PAYWALL` in `apps/web/src/lib/paywall.ts` (ships `false`) gates CSV export, cost-per-read,
  the Pro chips, the upgrade link, the referral reward copy, `/signup?plan=pro` and the
  `/pricing` plan cards. Server: `PLAN_ENFORCEMENT` is pinned `false` in `config.ts`, so
  `requirePlan` and `stackLimitFor` are no-ops. The plan plumbing is kept dormant on purpose;
  **`BETA` no longer controls any paywall** — it only drives the beta mark. Don't gate a feature
  on `BETA`, and don't flip `PAYWALL` without a billing provider and an explicit decision.
- **AGPL §13 source link.** `SOURCE_REPO_URL` (same file) feeds the public footer's GitHub link
  and the account menu's "Source code" entry. Keep both.
- **No analytics without a key.** PostHog loads from `src/lib/analytics.ts` only when the build
  sets `VITE_POSTHOG_KEY`. Never inline a project key in `index.html` again; self-hosted copies
  must report to no one.
- **Legacy identifiers stay `flimsi`.** The `flimsi_session` / `flimsi_oauth_state` /
  `flimsi_apple_state` cookies, the `flimsi_address` column, `*.flimsi.local` synthetic sender
  addresses, the `in.flimsi.app` inbound domain, the `flimsi_security_pass` cookie and the
  `flimsi:` prefix swept by `lib/storage-namespace.ts` are load-bearing for live data. Renaming
  any of them logs users out or breaks mail routing.
- **Two repositories.** Development, CI and Railway deploys happen in the private
  `Cooksonia-labs/nevarro-archive`. The public `Cooksonia-labs/nevarro` is a copy:
  `.github/workflows/sync-public.yml` copies the **files** of `main` there after every push
  (never history, a generic commit message, token `PUBLIC_REPO_TOKEN`). So everything merged
  to `main` here is published within minutes: treat every commit as public. Never push this
  repository's history to the public one, and never commit to the public one directly — the
  next sync overwrites it. Outside pull requests are applied here by hand (`CONTRIBUTING.md`).
- **Public repo hygiene.** No real user addresses, IDs, personal names or local paths in tests,
  fixtures, docs or follow-ups. Security findings that are still open never go in the tree;
  they are added to `SECURITY-REVIEW.md` once fixed.

---

## Stack

| Layer                | Choice                                     |
| -------------------- | ------------------------------------------ |
| Backend              | Node.js 20 + TypeScript + Fastify          |
| ORM + Migrations     | Prisma                                     |
| Background Jobs      | BullMQ + Redis (scaffold only in Phase 1)  |
| Database             | PostgreSQL 16                              |
| Frontend             | React + TypeScript + Vite                  |
| Styling              | Tailwind CSS (dark mode: `class` strategy) |
| Package manager      | pnpm (workspaces)                          |
| Node version         | Pinned via `.nvmrc` to 20                  |
| Backend tests        | Vitest + Supertest                         |
| Frontend tests       | Vitest + Playwright                        |
| Linting / formatting | ESLint + Prettier                          |
| Containers           | Docker Compose (dev only)                  |
| CI                   | GitHub Actions                             |

The stack is **locked** for Phase 1. Don't swap libraries without explicit approval.

---

## Working Rules (Non-Negotiable)

1. **Branch per step.** Format: `phase-N/0X-step-slug`. Never commit to `main`.
2. **Conventional commits, every time.** Prefixes: `feat:`, `fix:`, `chore:`, `docs:`, `test:`, `refactor:`, `build:`, `ci:`.
3. **Commit after every logical unit** — not "end of step." Every working sub-step gets a commit.
4. **Never bundle unrelated changes.** One concern per commit.
5. **Before every commit:** run `pnpm lint && pnpm test`. Red bar = no commit. (Applies once tooling exists.)
6. **Open a PR per step** into `main`. Squash merge.
7. **No secrets in code.** Everything via `.env`. Keep `.env.example` in sync.
8. **Stop and ask** if a step is ambiguous. Never silently expand scope.
9. **Update this file** when conventions change. It is the source of truth.

---

## Repo Structure (Target End-State of Phase 1)

```
nevarro/
├── apps/
│   ├── api/                          # Fastify backend
│   │   ├── src/
│   │   │   ├── server.ts
│   │   │   ├── config.ts
│   │   │   ├── db.ts
│   │   │   ├── routes/               # auth, health, issues, notifications, inbound-email
│   │   │   ├── services/             # business logic
│   │   │   ├── schemas/              # zod request/response schemas
│   │   │   └── core/                 # security, plugins, logging
│   │   ├── prisma/
│   │   │   ├── schema.prisma
│   │   │   └── migrations/
│   │   ├── tests/
│   │   └── package.json
│   ├── web/                          # React frontend (Vite)
│   │   ├── src/
│   │   │   ├── pages/
│   │   │   ├── components/
│   │   │   ├── lib/                  # app-only glue (api bootstrap, toast)
│   │   │   └── styles/
│   │   ├── tests/
│   │   └── package.json
│   ├── mobile/                       # Expo (SDK 54, New Arch) — native-feel app
│   │   ├── app/                      # expo-router file tree
│   │   │   ├── (auth)/login, signup
│   │   │   ├── (app)/(home)/index (inbox), issues/[id]   # native Stack
│   │   │   ├── (app)/settings
│   │   │   └── _layout.tsx           # providers (gesture, sheet, swipe-prefs)
│   │   ├── src/components/           # SwipeableRow, IssueActionsSheet
│   │   ├── src/lib/                  # api, push, haptics, swipe-prefs, theme, elevation
│   │   ├── babel.config.js           # babel-preset-expo (auto-adds worklets plugin)
│   │   └── package.json
│   └── extension/                    # MV3 browser extension (Chrome + Firefox)
│       ├── manifest.json             # MV3 manifest
│       ├── src/
│       │   ├── background.ts         # service worker (context menu, clip-by-url)
│       │   ├── content.ts            # Readability extraction + in-page toast
│       │   ├── popup/                # action popup (Sign in + Clip this page)
│       │   ├── options/              # settings page (API base URL)
│       │   └── lib/                  # storage + api client wrapper
│       └── vite.config.ts            # vite + @crxjs/vite-plugin
├── packages/
│   ├── api-client/                   # platform-agnostic fetch client + types
│   ├── hooks/                        # ApiProvider, AuthProvider, useIssues/...
│   ├── email/                        # @nevarro/email — React Email templates
│   └── ui/                           # @nevarro/ui — brand tokens, Mark + Wordmark logo
├── docs/
│   ├── PHASE_1.md
│   ├── PHASE_2.md
│   ├── PHASE_3.md
│   └── architecture/
│       ├── overview.md
│       └── decisions/
│           └── 0001-monorepo-pnpm.md
├── .github/workflows/ci.yml
├── docker-compose.yml                # postgres + redis (dev)
├── CLAUDE.md                         # this file
├── README.md
├── .env.example
├── .editorconfig
├── .gitignore
├── .nvmrc
├── package.json                      # workspace root
└── pnpm-workspace.yaml
```

---

## Commit Conventions

Format: `<type>(<scope>): <subject>`

- `<type>`: `feat`, `fix`, `chore`, `docs`, `test`, `refactor`, `build`, `ci`
- `<scope>` (optional): `api`, `web`, `db`, `auth`, etc.
- `<subject>`: imperative mood, lowercase, no trailing period

Examples:

- `feat(api): add health check endpoint`
- `test(web): cover ThemeToggle persistence`
- `chore: configure eslint for typescript`
- `build: scaffold fastify app with pnpm`

One concern per commit. If you're about to write "and" in a commit subject, split it.

---

## Naming Conventions

- **Branches:** `phase-N/0X-step-slug` (e.g. `phase-1/03-fastify-skeleton`)
- **TypeScript / React component files:** `PascalCase.tsx` (e.g. `ThemeToggle.tsx`)
- **Other TypeScript files:** `kebab-case.ts` (e.g. `auth-context.tsx`, `api.ts`)
- **TS variables / functions:** `camelCase`
- **TS types / interfaces:** `PascalCase`
- **Env vars:** `SCREAMING_SNAKE_CASE`
- **DB tables (Prisma models):** `PascalCase` singular in schema; mapped to `snake_case` plural via `@@map` (`users`, `newsletter_issues`)
- **DB columns:** `snake_case` via `@map`

---

## Commands Cheat Sheet

These scripts land in the root `package.json` during Step 2; treat as aspirational until then.

| Command                               | What it does                                    |
| ------------------------------------- | ----------------------------------------------- |
| `pnpm install`                        | Install all workspace deps                      |
| `pnpm dev`                            | Run API and web dev servers together            |
| `pnpm dev:api`                        | Run Fastify with hot reload on `localhost:3000` |
| `pnpm dev:web`                        | Run Vite on `localhost:5173`                    |
| `pnpm --filter @nevarro/mobile start` | Run Expo (open in Expo Go on a device)          |
| `pnpm lint`                           | Lint all workspaces (ESLint)                    |
| `pnpm format`                         | Format with Prettier                            |
| `pnpm test`                           | Run all workspace tests (Vitest)                |
| `pnpm db:up`                          | Start Postgres + Redis via Docker Compose       |
| `pnpm db:down`                        | Stop Postgres + Redis                           |
| `pnpm db:migrate`                     | Run Prisma migrations: `prisma migrate dev`     |
| `pnpm db:generate`                    | Regenerate Prisma client                        |
| `pnpm db:studio`                      | Open Prisma Studio                              |

---

## Where Code Lives

- **Backend code:** `apps/api/src/`
- **Backend tests:** `apps/api/tests/`
- **Frontend code:** `apps/web/src/`
- **Frontend tests:** `apps/web/tests/`
- **Mobile code:** `apps/mobile/app/` (expo-router screens) + `apps/mobile/src/`
- **Browser extension:** `apps/extension/` (`@nevarro/extension`, MV3) — popup, options, content/background scripts
- **Prisma schema:** `apps/api/prisma/schema.prisma`
- **Migrations:** `apps/api/prisma/migrations/`
- **BullMQ workers:** `apps/api/src/workers/` (run with `pnpm --filter @nevarro/api worker`)
- **One-shot scripts:** `apps/api/scripts/` (e.g. `rebuild-cf-matrix.ts`)
- **Docs & specs:** `docs/`
- **Architecture decisions:** `docs/architecture/decisions/` (ADRs, numbered `NNNN-slug.md`)
- **Shared API client + types:** `packages/api-client/` (`@nevarro/api-client`) — imported by web, mobile, and extension
- **Shared React hooks:** `packages/hooks/` (`@nevarro/hooks`) — `ApiProvider`, `AuthProvider`, `useIssues`, `useIssueEvent`, `useNotificationPreference`, `useRecommendations`, `useAlternatives`
- **Shared UI (Phase 4):** `packages/ui/` (`@nevarro/ui`) — brand tokens (`tokens`, `neutralSteps`, `cssVars`, `tailwindColors`), logo (`Mark`, `Wordmark`, `Logo`), typography tokens (`fontFamily`, `fontSize`), reading wrapper (`Prose`), tabular numerics (`Numeric`), curated icon re-export (`Archive`, `ArrowLeft`, `BookOpen`, `Check`, `Clock`, `Inbox`, `Moon`, `Search`, `Sun`, `X`). Brand direction recorded in `docs/design/identity.md`; voice guide in `packages/ui/src/brand/voice.md`. Internal preview at `/dev/components` (route in `apps/web/src/pages/DevComponents.tsx`). **Brand (Nevarro visual identity, 2026-07):** folded-paper "N" monogram + lowercase "nevarro" sans wordmark (double-r in brand blue). Cool slate neutrals, blue `accent` (#0052d9 light / #6ea8ff dark), emerald `success`. The vivid `--brand-blue`/`--brand-blue-deep`/`--brand-navy`/`--brand-ice` tokens (`tokens.brand`, Tailwind `brand-*`) are **logo-only** — never use them for text/UI; reach for `accent`/`success` (AA-verified by `contrast.ts`). Mark geometry is mirrored in `packages/ui/src/brand/logo.tsx`, `apps/web/public/favicon.svg`, and `scripts/gen-brand-assets.mjs` — keep all three in sync.

### Typography

- Fonts: **Apple system stack (SF Pro) for UI**, with Inter Variable as the cross-platform fallback; Source Serif 4 Variable (long-form reading); SF Mono → JetBrains Mono Variable fallback (tabular numerics). The UI face leads with `ui-sans-serif, -apple-system, …` so it renders as SF on Apple devices and Inter elsewhere (`fontFamily.sans` in `packages/ui/src/typography.ts`).
- Inter + Source Serif + JetBrains Mono are still self-hosted via `@fontsource-variable/*` and `apps/web/src/styles/fonts.css` (latin + latin-ext subsets only) as fallbacks. Never load from the Google Fonts CDN.
- **Materials (Apple frosted glass):** `--material` / `--material-strong` tokens + the `.material` / `.material-strong` utilities (`apps/web/src/index.css`) are the only way to do translucent chrome (top bars, sheets, popovers, toasts). They carry an opaque `@supports not (backdrop-filter)` fallback so text contrast never depends on the blur. Radii (continuous corners), soft layered `shadow-*`, and the `ease-ios` curve live in `apps/web/tailwind.config.js`.
- Sizes: pick a step from `fontSize` in `packages/ui/src/typography.ts` (`xs..3xl` for UI, `prose-sm/base/lg` for reading body). No `text-[17px]` arbitrary values.
- Money + stats values wrap in `<Numeric>` so digits align (tabular figures); use `variant="mono"` for stats screens and tables.
- Reading body wraps in `<Prose>` from `@nevarro/ui`; styling rules live in `apps/web/src/styles/prose.css`.

### Icons

Curated set is exactly 10 glyphs, re-exported from `packages/ui/src/icons/index.ts`. **Importing from `lucide-react` outside that file should fail review.** Adding a new icon requires deleting one — keep the audit comment in that file current.

### Reading view (`/issue/:id`)

`apps/web/src/pages/IssuePage.tsx` is the long-form reader. Surrounding pieces:

- **Chrome / rail / dot / type:** `apps/web/src/components/issue/` — `ReaderChrome` (floating top bar, hides on scroll-down, returns on scroll-up or mouse-to-top within 150ms), `ReadingRail` (TOC + sticky actions + 2 related from same sender, ≥1100px), `ProgressDot` (scroll-progress SVG ring), `TypeControls` (width / size / theme dropdown), `Lightbox`, `FootnotePopover`, `EndOfArticle`, `TTSMiniPlayer`.
- **Reader helpers:** `apps/web/src/lib/reader/` — `body-query` (fetch + sanitize via DOMPurify), `prefs` (`useReaderPrefs` hook + localStorage keys `nevarro:reader:{width,size,theme}`), `toc` (heading slugger + IntersectionObserver scroll-spy), `images` (lazy + blur-up + lightbox click), `footnotes` (inline popovers for `<sup>`/`.footnote-ref` anchors), `related` (same-sender helper), `share` (Web Share API + clipboard fallback), `tts-context` (Web Speech API + global mini-player).
- **Themes:** `apps/web/src/styles/reader-themes.css` adds `light`, `dark`, `sepia`, `high-contrast`, `true-black` overrides via `[data-reader-theme="…"]` on the page wrapper. System theme = omit the attribute.
- **TTS player** is mounted globally in `main.tsx` inside `<TTSProvider>` so playback survives navigation. Reader-side button uses `useTTS().start({issueId, title, text})`.

### Reader tools (Home reader overlay)

`components/home/ReaderOverlay.tsx` pins a small floating bar at the foot of the
overlay with **three** tools: Listen, Summarize and Share.

**Highlighting was removed from the product** (2026-09-19, `feat/reader-drop-highlight`).
The tool, `lib/reader/highlights.ts`, `use-highlights.ts`, the `listHighlights`/
`createHighlight`/`deleteHighlight` client methods, `routes/highlights.ts` and its
schemas are all deleted. **The `Highlight` Prisma model and the `highlights` table
are deliberately retained** so highlights readers had already saved are not
destroyed — nothing in `src/` reads or writes them, and the model staying in
`schema.prisma` is what keeps `prisma migrate diff` from emitting a `DROP TABLE`.
Dropping the table is a separate, explicit decision. Don't re-add the tool as a
"restore"; removing it was the ask.

The **"Summarize" tool is not stubbed.** It calls `GET /issues/:id/summary`
through `useIssueSummary`, the same path `ListenButton` uses, and renders the
result in a panel above the body. It was a `showToast('AI summaries are coming
soon.')` placeholder long after the endpoint shipped, so the reader's most
prominent AI affordance did nothing while the identical feature worked
elsewhere. Without an AI credential the route 503s and the overlay says "AI
summaries aren't configured yet" — distinct from a generic failure, because only
one of those is worth retrying.

### Inbox

`apps/web/src/pages/Inbox.tsx` composes the inbox view; the row + list + toolbar live under `apps/web/src/components/inbox/`.

- **Density.** Three rows of varying height: `comfortable` (88px, default), `cozy` (64px), `compact` (40px). Heights live in `apps/web/src/lib/inbox/density.ts`. `useInboxDensity` (`lib/inbox/use-density.ts`) persists the choice under `nevarro:inbox:density`. Toggle lives in the toolbar; switching does not refetch — the virtualizer just remeasures.
- **Unread treatment.** Unread is a 3px left-edge bar tinted with `var(--accent)` — no bold-everything. See `IssueRow`.
- **Sender avatars.** Initials chip backed by a deterministic 10-step palette in `lib/inbox/avatar.ts` (DJB2-style hash on `sender.id`, cached in a module-level `Map`). Same sender → same color across reloads.
- **Time grouping.** `Today / Yesterday / This week / Earlier` headers interleaved into the virtualized list (`lib/inbox/groups.ts`). The list also renders a sticky group label pinned to the top of the scroll area (`GroupHeaders.tsx`).
- **Hover quick actions.** `QuickActions` (`components/inbox/QuickActions.tsx`) — save / snooze / archive icon buttons that fade in on row hover and replace the badge cluster. Click is `stopPropagation`'d so it doesn't open the row.
- **Selection.** When `selectedCount > 0`, the toolbar morphs into a bulk-action bar (count + save / snooze / archive + clear). `Esc` clears selection from anywhere in the page.
- **Empty folders.** `EmptyFolder.tsx` ships a per-folder copy + a `Browse subscriptions` CTA to `/recommendations`. Distinct copy for search-with-no-matches.

### Visual regression for the inbox

`apps/web/e2e-visual/` holds Playwright screenshot tests run via `pnpm --filter @nevarro/web test:visual`. Two specs: `inbox-densities.spec.ts` (the `/dev/inbox-fixtures?theme=light|dark` fixture) and `public-screens.spec.ts` (Task 4.14 — landing/pricing/privacy/terms/login/signup/`/dev/components`/404 at desktop+mobile × light+dark, full-page, `reducedMotion: reduce` so the AuthShell rotation freezes). Baselines live in the per-spec `*-snapshots/` dirs. Use `test:visual:update` to refresh when intentional visual changes land. **It will not refresh a stale baseline that still passes** — `maxDiffPixelRatio: 0.01` on the 900×1400 home canvas tolerates ~12,600 changed pixels, which has been enough to hide a whole UI chip, two rail icons and an avatar-to-logo switch at once, leaving a set where some baselines showed a component and others didn't. To force a genuine refresh, delete the PNGs and re-run so every shot is written as missing. Baselines are platform-specific (`*-chromium-darwin.png`); CI on a different OS needs its own set, so **`test:visual` is deliberately NOT run in CI**. Authed-screen baselines need a session fixture (follow-up).

### Accessibility & contrast (Task 4.14)

The a11y surface is enforced, not aspirational:

- **Contrast audit.** `packages/ui/src/contrast.ts` (`auditContrast`, `contrastRatio`) computes WCAG ratios for every real fg/bg token pair in both themes; `apps/web/tests/contrast.test.ts` fails the build if a body-text pair drops below AA 4.5:1. Exemptions must carry a written rationale.
- **`--text-muted` token.** Muted text (timestamps/captions/helper) uses `--text-muted` (alias of n-600, 6.5:1+), exposed as the `text-muted` Tailwind class. **Never use `text-neutral-500` or `--n-400` for text** — n-500 is ~4.1:1 and n-400 is ~2.3:1 on the page background; both fail AA for normal text. Either is fine for **non-text** (borders, icons, `aria-hidden` glyphs). Four n-400 text usages shipped anyway (newsletter domains in Discover, the info card and the landing search demo) because the axe suites were sampling mid-transition and blending the colour away — see `e2e-a11y/audit-helpers.ts`.
- **Focus ring.** A global `:focus-visible` accent outline in `index.css` (`:where()`-scoped, specificity 0) is the floor; component `focus:ring`/`focus:outline-none` still win.
- **axe.** `test:a11y` (public routes, web-only, `playwright.a11y.config.ts`) and `test:a11y:authed` (logged-in surface via a signup `setup` project, `playwright.a11y.authed.config.ts`, needs the DB) both fail on any serious/critical violation. Inbox uses **list semantics** (`role="list"`/`listitem` + `role="presentation"` virtualizer wrappers) — not grid. Avatar chips are tinted-bg + dark same-hue initials (white-on-saturated failed AA).
- **Lighthouse.** `test:lighthouse` (`lighthouserc.cjs`) asserts `categories:accessibility >= 0.98` on the public routes via `vite preview`. The `a11y-web` CI job runs axe + Lighthouse (web-only, no DB).
- **Print.** `apps/web/src/styles/print.css` + `<PrintFooter>` give `/issue/:id` and `/stats` clean black-on-white sheets with a brand mark.

### Inbox taste agent (Top pick)

A shared per-user **taste model** that learns what you'd most want to read (Phase 5.1, `phase-5/01-taste-agent`). **Statistical, no LLM** — deterministic and unit-tested.

- **Inbox "Top pick" card** — `apps/web/src/components/inbox/TopPickCard.tsx`, pinned atop the inbox on the default view only. `GET /inbox/top-pick` returns the single unread issue you're most likely to want, or `null` (cold start / empty inbox). `useTopPick` / `useTopPickFeedback` in `@nevarro/hooks`.
- **The model** lives in `apps/api/src/services/taste/`: `affinity.ts` aggregates recent `UserIssueEvent`s into per-sender / per-category affinity (reusing the CF engine's `weightForEvent` so weighting matches recs); `score-inbox.ts` is the **pure** blended scorer — `cosine(UserInteractionVector, sender embedding)` (nightly CF, via pgvector) + realtime affinity + recency − archive/down penalties — plus a deterministic "why". `taste-service.ts` is the Prisma glue. The CF term only contributes once the nightly matrix worker has run; until then the realtime layer carries the pick.
- **Feedback** (`InboxPickFeedback` model + `POST /inbox/top-pick/feedback`): more/less-like-this nudge sender taste, dismiss hides the issue; **any** feedback advances to the next pick.
- **Recs reuse the same model** (Phase 2): `recommendations/hybrid-ranker.ts`'s content score is now engagement-weighted **category affinity** (`contentScoreFor`), so a category you actually read outranks one you only subscribe to (0.5 floor for subscribed-but-unread).
- An LLM "why", mobile + digest surfaces, and weight tuning are open — see `followups/5.1-inbox-taste-agent.md`.

### AI provider layer

Nevarro is **provider-agnostic**. Every AI surface — Ask, Stack Review,
per-edition insights, issue summaries — goes through one internal interface, and
which vendor answers is `AI_PROVIDER`. Runbook: [`docs/AI_ACTIVATION.md`](docs/AI_ACTIVATION.md).

- **The contract** is `AIRequest` → `AIResponse` in `apps/api/src/services/ai/types.ts`.
  No vendor SDK type crosses it. `generate()` is the non-streaming path;
  `stream()` yields text deltas and is what Ask uses. `stream()` is **required**
  on the interface, not optional-with-a-capability-flag — a non-streaming vendor
  implements it over `generate` inside its own provider.
- **`apps/api/src/services/ai/providers/` is the only directory that may name a
  vendor or import its SDK.** Routes, React components, Prisma code, the domain
  AI services, the generic AI service and the registry must all stay
  vendor-blind. Enforced two ways: a `no-restricted-imports` block in
  `eslint.config.js`, and `apps/api/tests/vendor-sdk-boundary.test.ts`, which also
  catches a vendor SDK declared in any workspace `package.json` (invisible to
  ESLint) and the case where the lint rule is deleted.
- **Prompts and validation stay with their feature.** `services/ask/`,
  `services/stack-review/` and `services/insights/` keep their pure builders and
  parsers; they call `createAIService(deps).generate(...)`. Don't move a prompt
  into `services/ai/` — that would give each feature two homes.
- **`AI_PROVIDER` ≠ `ANTHROPIC_PROVIDER`.** The first picks the vendor; the
  second picks which Anthropic surface (first-party / bedrock / aws) the
  Anthropic provider talks to. Easy to confuse, different axes.
- **`AI_PROVIDER` reaches the Python search service too**, not just `apps/api`
  and the worker. `services/search/app/interpret.py::resolve_provider` reads
  `QUERY_AI_PROVIDER` (search-only override) → `AI_PROVIDER` (platform-wide) →
  `gemini`, so one project-level variable configures all three services. **The
  value spaces are not identical, and that asymmetry is guarded, not documented
  away:** search implements only `gemini` and `anthropic`, so any other value —
  including `fake`, which is legal and meaningful in `apps/api` — resolves to
  `None` and search's interpreter is `NullInterpreter`. It must never fall
  through to a live vendor; `fake` means "never call out", and the old
  `if anthropic … else gemini` would have started billable Gemini calls under
  precisely the setting chosen to prevent them. If you add a provider to
  `apps/api`, decide explicitly whether search implements it.
- **Two config defaults are load-bearing and commented as such.** `AI_ENABLED`
  defaults to `true` and `isAiEnabled` reads `config.AI_ENABLED !== false`;
  `resolveProvider` reads `config.AI_PROVIDER ?? 'anthropic'`. The test
  `Config` literal in `tests/helpers/test-server.ts` is now typechecked
  (`typecheck:tests`, run in CI) and carries both keys, but configs built any
  other way — `as Config` casts, partial overrides — can still omit them, so a
  truthiness check or a bare switch would silently switch AI features off.
  Don't "clean these up".
- **No retries in a provider.** A failed generation usually means unusable model
  output; retrying costs money without changing the answer, and the queue layer
  owns retry policy where one is wanted. Stack Review's tests pin exact call counts.
- **`fetchImpl` is the test seam for Anthropic only.** `resolveProvider` passes it
  to `createAnthropicProvider` and to nothing else — `fake` needs no transport and
  the Gemini SDK owns its own — so handing it to those two is **inert**, and a
  `forbiddenFetch` passed that way enforces nothing. A test that needs Gemini off
  the network stubs the **global `fetch`** (the SDK resolves it bare, at call
  time) and asserts on the spy. Never let an AI test reach a real vendor to make
  its point: the gemini credential-gate test did exactly that and turned a slow
  runner into a red `API tests` job.
- **`AI_PROVIDER=fake`** runs the app against a deterministic in-process provider
  — no network, no credential, every AI surface populated. Its canned output is
  tested against the real `parseReview` / `parseInsight`. Production refuses it,
  and `gemini` (registered, not implemented).
- **Citations are never trusted from the model.** Stack Review returns positional
  indices into a server-built block and `stack-review/parse.ts` validates them and
  recomputes the counts. Ask's citation list is the retrieved set itself; the `[n]`
  markers in its prose are checked by `services/ai/citations.ts` on the accumulated
  answer at persist time — never mid-stream, since a marker can straddle two deltas.
- **Telemetry is one pino line per call** (`services/ai/telemetry.ts`), not a table.

### Ask conversations — saved, resumable, deletable

Every Ask chat is kept. The server always persisted turns (`AskConversation` /
`AskMessage`); what was missing was the client ever pointing back at them, so a
reload silently started a new conversation and orphaned the old one — reachable
by the API, unreachable in the UI. `useAskConversations` /
`useAskConversationDetail` sat exported with zero call sites for that whole time.

- **The pointer is `nevarro:ask:active:v1`** (`apps/web/src/lib/ask/active-conversation.ts`),
  a `{userId, byScope}` blob keyed by `askScopeKey(mode, issueId)` —
  `library`, `discover`, `this_issue:<id>`. One running chat per corpus, so the
  mode toggle _moves between_ conversations instead of wiping the transcript.
  Keyed by user so a second account on the browser can't inherit the first's
  chat; **fails closed** (blocked storage = a fresh chat, never a wrong one).
- **`useAskChat` stays platform-neutral.** It takes `resumeId` +
  `onConversationChange` rather than touching `localStorage`, because
  `packages/hooks` is imported by mobile and the extension. `AskDock` passes
  `userId` into `AskPanel` for the same reason — the dependency is visible at the
  call site instead of hidden behind a `useAuth()` deep in the panel.
- **`hydratedRef` is the subtle part.** A conversation created in this session is
  marked hydrated so the stream isn't raced by a refetch of turns we're still
  writing; leaving it (mode switch, `reset()`) **un**-marks it, or toggling back
  shows an empty chat for a conversation that is in fact saved. Both directions
  are pinned by tests in `apps/web/tests/AskPanel.test.tsx`.
- **`GET /ask/conversations` requires at least one turn.** The row is created
  before the first question is validated, so every attempt that bounces off the
  daily cap leaves a titleless orphan; history must not show debris the user
  never saw as a chat.
- **`DELETE /ask/conversations/:id`** scopes ownership in the `where` (no
  check-then-act), 404s rather than 403s on someone else's id, and lets the FK
  cascade take the turns.
- **Destructive controls are armed, not `dblclick`.**
  `components/common/ConfirmButton.tsx` — first click swaps the label to "Click
  again to delete", second commits; blur, Escape, and a 4s timer disarm. A real
  double-click has no keyboard equivalent and no visible state.
  `pages/StackDetail.tsx` still hand-rolls the same idiom without the disarm
  paths and should adopt this component next time it's touched.

### Ask: blending the library with outside news

`library` mode could only ever answer from editions the reader subscribes to.
That is right for "what did Stratechery say about Apple" and wrong for "what is
going on with AI in the past week" — a question about the world that six
newsletters can only partly cover. Ask now blends both, and labels which is
which.

- **`services/ask/window.ts` — a pure lexical time-window parser.** Closed
  phrase set, `now` injected, conservative in one direction only: an
  unrecognised question returns `null` and retrieval behaves exactly as before.
  Deliberately **not** `stack-review/window.ts`, whose UTC-Monday bucket exists
  because its boundary is a cache key; "the past week" said on a Wednesday means
  a rolling seven days, and on a Monday morning the bucket would be hours wide.
- **The window is parsed once, in `routes/ask.ts`,** and threaded to both
  retrieval and the prompt. Parsing it in each place lets the two disagree about
  what "this week" meant — filtering from one instant while the answer claims
  another — and the reader cannot see the gap.
- **`services/ask/news.ts` + `news-registry.ts` — the outside leg.** Public
  RSS/Atom over `utils/net-guard.js` `fetchPublicUrl` (**not** `url-guard.ts`)
  and the existing `parseFeed`, ranked by the same `rankPassages` the edition
  path uses so both corpora are ordered on one footing. **RSS, not a search
  vendor:** no credential, no per-query billing, and it reuses a guard and a
  parser already in production. PR #258 deliberately deleted the DuckDuckGo/Brave
  web leg for _newsletter discovery_; this is a different capability answering a
  different question, and re-adding a paid vendor would reverse a recorded
  decision. `NewsSearcher` is the seam if breadth ever demands one.
- **Best-effort like `catalog.ts`.** Disabled flag, timeout, non-2xx, oversized
  body, guard rejection, garbage XML — all resolve to `[]`. It sits inside the
  SSE handler; a throw breaks a conversation over a CDN hiccup.
- **An undated feed item is dropped when a window is in force.** The reader
  asked about a period and an undated item cannot be shown to be in it.
- **Editions are ordered before news**, and `buildSourcesBlock` labels every
  entry `(your newsletters)` or `(the web)`. The label is what makes "lead with
  the reader's own newsletters" followable rather than merely ignored — without
  it the model sees ten indistinguishable sources.
- **Number first, then group.** `AskCitations` groups by origin for display, but
  `[n]` indexes the array the server sent, so the displayed number comes from
  the original position. Renumbering within a group repoints every marker and
  looks perfectly tidy doing it.
- **`hasWebSources` vs `newsAvailable` are different questions** and both are
  needed. The first is "did this turn get any" (derived from the sources); the
  second is "can Ask do this at all" (derived from config), and it is what stops
  a meta turn answering "I do not browse the web" after the leg is switched on.
- **Config:** `ASK_NEWS_ENABLED` (off by default), `ASK_NEWS_FEEDS`,
  `ASK_NEWS_TIMEOUT_MS`, `ASK_NEWS_MAX_FEEDS`, `ASK_NEWS_MAX_ITEMS`. The boolean
  is union-parsed, never `z.coerce.boolean()` — see the note above
  `INSIGHTS_ENABLED` for why coercion inverts a `false`.
- **Tests inject `lookup`, not just `fetchImpl`.** `fetchPublicUrl` resolves the
  host _before_ calling fetch, so stubbing fetch alone still performs real DNS;
  and `assertPublicUrl` calls `lookup(host, { all: true })`, so a stub returning
  a bare object throws, every case falls into the best-effort `[]`, and the
  suite goes green testing nothing. That happened on the first run here.

### Article hydration — how much of an edition we actually hold

`newsletter-feed.ts` `bodyFrom()` takes the first non-empty of `content:encoded`
/ `content` / `description` / `summary`, so for a publication that syndicates
excerpts **the excerpt _is_ the stored edition** and the article stays at
`sourceUrl`. That shipped as a Sidebar card reading "1 min read" above two
sentences: `readTimeSeconds` was 30 (the `Math.max(30, …)` floor in
`content-sanitizer.js`) — a correct measurement of a body that was never the post.

**`NewsletterIssue.bodyState` (`IssueBodyState`) is the answer to "may this
surface claim a read time".** `FEED_FULL` and `HYDRATED` → yes. `PENDING`
(hydration unresolved) and `EXCERPT_ONLY` (tried, couldn't do better) → no,
render the publisher link instead. `hydrationReason` records why, as a **column
not a log line**, because this app never configured its logger and `info()` is
discarded.

- **Pure extractor** `services/article-extract/extract.ts` — Readability + JSDOM.
  Refuses `not-readerable` / `no-extract` / `too-short` (<120 words) /
  `no-improvement` (<1.5× the body we already hold, so a page that just
  re-renders its own meta description is not "hydrated" over the top of itself).
- **Adapter** `services/article-extract/hydrate-service.ts` — fetches via
  `utils/net-guard.js` `fetchPublicUrl` (**not** `url-guard.ts` — the two guards
  take different DNS-resolver signatures), then runs the result through the
  existing `sanitizeEmailHtml` so body, snippet and read time come from **one
  writer at one wpm**. Don't add a second read-time implementation.
- **Queue `issue.hydrate`** + `workers/hydrate-worker.ts`, own rate-limit
  namespace (`hydrate:ratelimit:`) so article fetches can't starve a
  publisher's signup attempt. Job id is `hydrate-<id>` — **hyphens, not colons**.
- **Enqueued from one seam**, `persistSeedIssue`, which both subscribe-time
  seeding and the 6-hourly refresh flow through — and **after** the R2 write, or
  the compensating delete can drop a row the hydrator just filled.
- **`raw.html` is never overwritten.** It is the only record of what the feed
  gave us and a feed item is not re-fetchable once it rolls off the window. The
  page lands at `article.html`; the extracted body overwrites `sanitized.html`,
  which `htmlStorageKey` already points at — so the read path needed no change.
- **`onIssueStored` (the AI insight) is deferred for `PENDING` rows** and re-fired
  by the hydrate worker. Firing at creation would summarise the excerpt and
  store it as the edition's insight — thin, plausible, never revisited.
- Web side: `readMinutesLabel` is **module-private**; `issueLength` in
  `components/home/home-format.ts` is the only way to a length label and it
  requires the state. Backfill: `pnpm --filter @nevarro/api hydrate-thin-issues`
  (dry run by default; `-- --commit` to fetch).

### Web clips

Web clips share the `newsletter_issues` table via a `kind` discriminator
(`NEWSLETTER` | `WEB_CLIP`) and three optional columns (`source_url`,
`author`, `published_at`). Each user gets one synthetic `NewsletterSender`
row (`fromEmail = web-clips+<userId>@web-clips.flimsi.local`) auto-created
on first clip; their per-user `Subscription` to that sender is also
upserted on first clip. The inbox renders a "Web clip" badge for these
items via the new `kind` and `sourceUrl` fields on `IssueListItem`.

API surface for the extension:

- `POST /auth/extension` — bearer-only, requires a logged-in session; issues a 90-day bearer token.
- `POST /clips` — `{url, title, html, snippet?, author?, publishedAt?, readTimeSeconds?}`. Uploads HTML to R2 via `signer.putObject`.
- `POST /clips/by-url` — `{url}`; server-side `fetch` + `<title>` extract, then `createClip`. No DOM parser dependency.

### Stats dashboards (`/stats`, `/stats/advanced`)

The Phase 4 stats surface is built on a small set of shared primitives so every chart paints with the same palette and cadence.

- **`apps/web/src/components/stats/ChartFrame.tsx`** wraps every chart. It applies token-only background + border, reserves space for a big tabular-mono hero number per section, and exposes a quiet trailing action slot used by CSV export. **Charts inside ChartFrame must use `chartCssVars`** (`apps/web/src/lib/chart-colors.ts`) — never inline hex.
- **`DateRangePicker`** is the single 7d / 30d / 90d / 12mo control used on both stats pages. No "custom" calendar yet — it lands when a server-side metric grows a custom-window parameter.
- **`EmptyWidget` + `comeBackInLabel`** stand in for a chart when there isn't enough data to draw it honestly ("Come back in N days"). Never render a one-point chart that looks like a bug.
- **`ReadingHeatmap`** is the day×hour grid on `/stats/advanced`. Single-hue ramp keyed to `--accent`, sqrt-curve intensity so faint reads register, hover title + aria-label discloses the exact total. Backend: `GET /stats/heatmap?range=7d|30d|90d|12mo` (`apps/api/src/services/heatmap-service.ts`).
- **`CsvExportButton` + `apps/web/src/lib/csv.ts`** wires a small outlined chip — a quiet secondary action, not a primary CTA — to a Blob download. CSV is CRLF-separated, double-quote escaped.
- **Print rules:** `apps/web/src/styles/print.css` forces white-on-black, flips the dark-mode neutral ramp to print-friendly grays, and `print:hidden` Tailwind utilities drop date-range chips and CSV buttons. Cmd+P on `/stats` should produce a clean sheet.
- **Type sources:** `StatsResponse`, `StatsRange`, and `ReadingHeatmapResponse` live in `@nevarro/api-client`. The legacy `apps/web/src/lib/stats.ts` data layer (which imported a non-existent `api` singleton) has been deleted; use the `useStats` / `useReadingHeatmap` hooks from `@nevarro/hooks` instead.

### State surfaces (`@nevarro/ui` `EmptyState`, `LoadingState`, `ErrorState`, `NoConnection`, `NotFound`)

Every page and every async data boundary speaks the same vocabulary for empty, loading, and error states. **Don't write one-off "Loading…" strings or red one-liners** — reach for these primitives instead.

- **`EmptyState`** — one component, three variants: `first-run` (welcoming CTA), `filtered` (clear-filter CTA), `terminal` (intentionally empty, e.g. an archived folder cleared). Takes an `illustration` prop so each surface picks the glyph that fits.
- **`LoadingState` + `Skeleton`** — token-pulsed skeleton rows. Default is three rows of varying width; pass `children` for a custom shape that matches the loaded layout. **Skeletons replace "Loading…" for any content load.**
- **`Spinner`** — explicitly small (~14px). Reserved for **action confirmations only** (the moment after a button click while a save / send / swap is in flight). Never for content loads.
- **`ErrorState`** — friendly fallback used by error boundaries and async error branches. Pair with a real retry CTA wired to `query.refetch()`, never a one-line red error.
- **`NoConnection`** — full-page offline fallback; the slim `OfflineBanner` (`apps/web/src/components/OfflineBanner.tsx`) is the ambient affordance, driven by `useOnlineStatus` (`apps/web/src/lib/use-online-status.ts`).
- **`NotFound`** — branded 404 surface. Used by the router catch-all (`apps/web/src/pages/NotFound.tsx`) **and** by inline resource 404s like an unknown share token.

### Illustrations (`@nevarro/ui/illustrations`)

Six curated single-style line illustrations sit alongside the state components: `EmptyInbox`, `NoSenders`, `NoData`, `Offline`, `NotFound`, `GenericError`. Recipe: 240×160 viewBox, 1.5 stroke width, `currentColor`, round caps + joins, no fill. **Importing illustrations from anywhere else (or any third-party set) should fail review** — keep the visual vocabulary tight.

### Toasts (`apps/web/src/lib/toast.tsx`)

Four-tier taxonomy. Pick by _consequence_, not just tone:

- `success` — subtle, **auto-dismiss 3s**, `role=status`
- `info` — neutral status, **auto-dismiss 5s**, `role=status`
- `warning` — needs the user to read it, **manual dismiss**, `role=alert`
- `error` — something failed, **manual dismiss + retry action slot**, `role=alert`

Variants are tinted with brand tokens (`--success`, `--accent`, `--spend`, `--danger`) via a per-toast `--accent-line` CSS variable so the left border and action button colour stay in sync. **Bare `alert()` is forbidden** — route everything through `useToast()`.

### Delight & micro-interactions (Task 4.13)

Small flourishes, all of them opt-out and quiet by default. Logic lives in `apps/web/src/lib/delight/`, components in `apps/web/src/components/delight/`.

- **Motion gating is non-negotiable.** Every animation funnels through `useMotionEnabled()` (or `motionEnabledNow()` for imperative callers) in `lib/delight/motion.ts`. It's true only when the OS `prefers-reduced-motion` is _not_ `reduce` **and** the in-app "Reduce motion & effects" switch is off. The OS setting is authoritative — the in-app switch can only quiet things further. New delight must gate on this; don't add a raw `animate-*` class that ignores it.
- **Prefs** (`lib/delight/prefs.ts`) — one `nevarro:delight:v1` blob, `useSyncExternalStore`-backed, two off-by-default switches: `sound` and `reduceEffects`. React reads with `useDelightPrefs()`; non-React callers sample `getDelightPrefs()`. Surfaced in the **"Sound & motion"** settings section (`id="feel"`).
- **Keyframes** live in `apps/web/tailwind.config.js` (`save-pop`, `shimmer`, `row-exit`, `milestone-pop`) — the shared motion vocabulary. New delight animations add a named keyframe here rather than inlining.
- **Save moment** — `SaveBurst` (the `BookOpen` save control; it flushes accent + springs) plus `triggerSaveDelight()` which plays the soft Web Audio "tock" (`sound.ts`, opt-in + focus-gated) and, on the **first save of the local day** only (`first-save.ts`), a small `canvas-confetti` pop (`confetti.ts`, lazy-imported, canvas-guarded). Bulk saves skip the moment. **There is no bookmark icon** — the curated 10-icon set dropped it; save uses `BookOpen`.
- **Undoable archive** — `lib/inbox/use-undoable-archive.ts`. Archiving (single / quick-action / bulk) slides the row off (`row-exit` on `IssueRow`) while the survivors glide up to close the gap (a time-boxed transform transition in `InboxList`, so scrolling stays crisp), shows an "Archived · Undo" toast, and **defers the real mutation by 5s**. Undo cancels + restores; a failed commit restores + offers retry; pending commits flush on unmount. Bulk = one toast, one undo.
- **Milestones** — `lib/delight/milestones.ts` detects newly-crossed milestones from the shared `['stats']` query **and the `['subscriptions','savings']` query** (100 reads, 1-week streak, **first $20 saved by canceling** — `savings-20`, keyed to `SavingsSummary.totalSavedCents >= 2000`), remembers them in `nevarro:delight:milestones-seen`, and `MilestoneWatcher` shows a shareable `MilestoneCard` (confetti, native share + canvas PNG via `milestone-image.ts`). `nextUnseenMilestone(MilestoneInput)` takes `{ stats, savings? }`; savings is optional so the effect re-fires once the cost query resolves. `MilestoneWatcher` is mounted in **both** the classic `/inbox` and the reading-Home `HomeShell` (the primary authed surface), so milestones actually reach users.
- **Konami** — `lib/delight/use-konami.ts` + `KonamiPanel` (mounted in the inbox). ↑↑↓↓←→←→ B A opens a hidden stats panel.
- **Brand gallery shortcut** — `lib/delight/use-brand-egg.ts` + `BrandEgg` (mounted globally in `main.tsx`). Type `nevarro` then **Ctrl+Shift+?** to jump to the `/dev/components` brand gallery.
- **Snake.io mini-game** — `lib/delight/use-typed-word.ts` + `lib/delight/snake-engine.ts` (pure, unit-tested) + `SnakeGame` (mounted globally in `main.tsx`). Type `snake` to launch a full-screen slither-style game: mouse-steered worm vs ~5 AI bots, eat orbs to grow, hold to boost, Esc to quit. The engine is canvas-free and pure; `SnakeGame` does the canvas + rAF loop and guards a null 2D context (jsdom).
- **Pixel mode** — `lib/delight/pixel-egg.ts` (module-level flag + `usePixelEgg`/`usePixelGrid`) + `PixelEgg` (mounted globally in `main.tsx`) + `lib/delight/pixel-paint.ts` (the shared canvas pipeline) + `components/inbox/PixelMark.tsx` (`PixelLogo`, `PixelMonogram`). Type `pixel` (or `pixle`) and the app de-rezzes; type it again or press Escape to exit. **Session-only on purpose** — no localStorage, so a reload always returns to normal and nobody gets stuck thinking their inbox is broken.
  - **What turns on:** every newsletter mark _and_ the Nevarro mark (`components/delight/BrandMark.tsx`, swapped in at `HomeRail` + `InboxHeader` only), the favicon (`lib/delight/pixel-favicon.ts`), and a faint CSS scanline wash keyed off `html[data-pixel-mode]`. The **wordmark deliberately never pixelates** — "nevarro" at a 12-block grid is mush — and print stays vector.
  - **The activation moment:** flat square confetti (`popPixelBurst`), a square-wave arpeggio (`playPixelBlip`; `playPixelDown` on the way out), and a `PIXEL MODE / Esc to exit` banner (`PixelModeToast`, deliberately outside the `useToast()` taxonomy). The egg used to flip silently, which read as a rendering bug.
  - **Crunch-down:** activation steps the grid 48 → 24 → 12 over ~390ms. The steps live in the **store**, not in each canvas, so every mark de-rezzes in lockstep; per-component timers would tear rows apart. Skipped (straight to 12) when motion is off — the egg is a static state, so quieting motion drops the transition, not the effect.
  - **Load-bearing rules.** The backing store must equal the CSS box in device pixels — any mismatch makes the browser resample smoothly and silently undoes the pixelation. The effect is a downscale-to-grid then a nearest-neighbour upscale; one-step scaling just resizes. `PixelLogo` keeps image loading (`[src]`) and repainting (`[grid]`) in **separate effects**, or every crunch step re-fetches and rows flicker out of sync. Monogram initials are alpha-thresholded rather than averaged so letters stay crisp two-colour type. Guards a null 2D context **and** a missing `Path2D` (jsdom lacks both).
  - **The brand mark is drawn with `Path2D`** over `MARK_GEOMETRY`, newly exported as data from `@nevarro/ui` — synchronous (keeps up with the crunch), untainted (the favicon needs `toDataURL`), and no fourth copy of geometry already mirrored in three places.
  - **`favicon.ts` has an override layer** (`setFaviconOverride`) sitting under the sync pulse, and `stopFaviconPulse` restores to it. Without that, a sync finishing while the egg is on captures the pixel icon as "the original" and restores to it forever. Pinned by `tests/pixel-favicon.test.ts`.
  - Two choices here were made by **rendering them, not reasoning about them**: an 8-block favicon (picked for even 32px division) lost the mark's diagonal, and navy scanlines at 4.5% moved the dark page by ~1/255 — invisible. Eyeball this egg on a real page in both themes before trusting a change to it.
- **Egg conventions.** All four eggs (brand gallery, Konami, Snake, pixel mode) ignore text fields. Typed-word eggs share `use-typed-word.ts`. **Four eggs total — keep it to these four; don't add more** without an explicit ask. (The Flimsiplast lore egg was removed with the Nevarro rename, 2026-07-04. Pixel logos were added on an explicit ask, 2026-07-22, and grew into full pixel mode — pop, crunch, brand mark, favicon, scanlines — on another, 2026-08-08.)
- **Loading personality** — `Skeleton` has an opt-in `shimmer` prop (brand-accent sweep; gate on motion at the call site, used on the inbox loading rows); `FaviconPulse` (mounted in `main.tsx`) pulses a canvas-rendered favicon while React Query has requests in flight.

### Error boundary (`apps/web/src/components/PageBoundary.tsx`)

Every route element is wrapped in `PageBoundary` via the `withBoundary` helper in `router.tsx`. A runtime crash on any single page renders the `ErrorState` fallback with a `Reload` button instead of a white screen. Captures flow through `window.nevarroSentryCapture` (registered via `registerSentryCapture` in `apps/web/src/lib/sentry.ts`) so the Sentry SDK stays out of the bundle until we're ready to wire it.

### Offline banner

`OfflineBanner` is mounted globally in `main.tsx`. It listens to `navigator.onLine` + `window` `online`/`offline` events via `useOnlineStatus` and renders a slim sticky strip above all page chrome the moment connectivity drops. Hidden via `print:hidden`.

### Onboarding (`/onboarding`)

First-run is an **"Add newsletters" discovery surface, not a forwarding-setup wizard.** New users search any topic / publication and subscribe in a tap; Nevarro routes every issue to the reading inbox, so there are no forwarding rules to configure. Sources of truth:

- **Backend.** `apps/api/src/services/onboarding-service.ts` owns the step counter. `setOnboardingStep` clamps to `[0, ONBOARDING_COMPLETE_STEP]` (currently 3); when the user crosses the final threshold it idempotently seeds a single welcome issue from a synthetic **per-user** "The Nevarro Team" sender (`team+<userId>@welcome.flimsi.local` — per-user like web clips, because issues hang off senders and a shared sender would broadcast every user's welcome issue to every subscriber). The welcome HTML body is uploaded to storage (`welcome/<userId>.html`) **before** the row is created, so a storage failure never strands a row the reader 404s on; without a signer no welcome issue is seeded. Seed failures are swallowed — the step bump still succeeds. Wired at `PATCH /auth/onboarding`.
- **Hook.** `useUpdateOnboardingStep` mutation hook (`@nevarro/hooks`, `use-onboarding.ts`) invalidates `['auth', 'me']` on success so `AuthProvider.user.onboardingStep` stays in sync with no manual refetch.
- **Page.** `apps/web/src/pages/Onboarding.tsx` is a thin shell: an `InterestPicker` step, then the shared `NewsletterDiscover` surface (`starterSuggestions` on, `closeLabel="Open my inbox"`). Signup redirects here after registration.
- **Completion is a two-way contract — don't break either half.** Finishing **awaits** `ONBOARDING_COMPLETE_STEP` (the write that seeds the welcome issue) before replacing to `/home`, and `useUpdateOnboardingStep` writes the new step **into** the `['auth','me']` cache before invalidating. Both exist because `HomeShell` reads `user.onboardingStep` and `<Navigate to="/onboarding">`s anyone below `ONBOARDING_COMPLETE_STEP` — the only thing that rescues a user who closed the tab mid-signup (nothing else in the web app reads the field). Fire-and-forget the mutation, or invalidate without the `setQueryData`, and finishing onboarding bounces straight back into it. `ONBOARDING_COMPLETE_STEP` is exported from `@nevarro/api-client` so both sides compare the same number; it mirrors the server constant in `onboarding-service.ts`.
- **Components.** `apps/web/src/components/onboarding/OnboardingSuggestions.tsx` renders three starter newsletter cards from `GET /recommendations?limit=3&onboarding=true`, falling back to a curated `POPULAR_STARTERS` seed list on cold start; each subscribes in one tap. It's shown by `NewsletterDiscover` when the `starterSuggestions` prop is set.

The prior step-wizard primitives (`StepShell` / `AddressReveal` / `ForwardingGuide` / `ScanProgressCard`) were **removed** when onboarding became discovery-first — don't reach for them. The per-user delivery address is **no longer surfaced anywhere in the UI** (removed from Settings → Profile and the `/dashboard` stub along with all email-forwarding copy); it remains internal plumbing for ingestion only.

Gmail OAuth scan is intentionally **not** part of the surface yet — when `/auth/google` ships, first-run can add a "Connect Gmail (60s)" branch alongside the discovery flow.

### First-run quick guide

Onboarding gets newsletters into the account; it doesn't explain the app. The **quick guide** (`components/home/HomeGuide.tsx`) does — four beats shown once per browser the first time someone lands on the reading Home, mounted in `HomeShell`. While `lib/beta.ts` `BETA` is on there is a **fifth**, closing beat that names the public beta and points at the feedback paths; it drops out of the array when the flag flips, so the count is 4 or 5 depending on the flag — don't hardcode either.

- **Beat 2 is the reason it exists.** The rail is icon-only, so eight spaces are otherwise discoverable only by hovering glyphs one at a time. The miniature renders labels straight from `PRIMARY_SPACES`/`SETTINGS_SPACE` in `components/home/spaces.tsx` — **don't hardcode a second copy**, and note the grid is `grid-flow-col grid-rows-4` so each column is a contiguous top-to-bottom run of the real rail order.
- **Shared shell.** `components/common/IntroWalkthrough.tsx` owns the modal chrome (dialog semantics, Escape, backdrop dismiss, step dots, Back/Next, motion gating) for **both** this and `StacksIntro`. A third walkthrough composes it too rather than re-implementing the dialog; `testIdPrefix` keeps each one's selectors stable.
- **Gate.** `lib/home/guide-seen.ts`, key `nevarro:home:guide-seen`, mirrors `lib/stacks/intro-seen.ts` and **fails closed** when storage is blocked. The open effect is gated on onboarding being complete, so a user bounced back into first-run doesn't burn the flag on a Home they never saw.
- **Always reachable:** the account menu's "Quick guide" entry and a ⌘K command, so the once-per-browser gate can never lose it.
- Fixture: `/dev/home-fixtures?guide=1` (beside `?palette=1`) backs the visual baselines; the authed axe suite audits every beat in both themes.

### Pinned stack on Home

A reader can pin **one** Stack to the top of the reading Home (`components/home/PinnedStackCard.tsx`, rendered above `StartHereHero` in `HomeSpace`; the pin control is the button overlaid on every `StackCard`).

- **`User.pinnedStackId`, a nullable FK — not a flag on `Stack`.** Pinning is the reader's choice about their own Home, so a boolean on the stack would broadcast one reader's pin to everyone who saved it. It also makes "at most one pinned stack" a schema guarantee. `onDelete: SetNull`, never Cascade.
- **Pinnable = owned or saved**, not any public stack; misses are **404** like every other stack read. `getPinnedStack` re-checks access rather than trusting the FK, because unsaving or re-privatising leaves a stale pin that no `SetNull` clears — Home just stops showing it.
- **One endpoint pair**: `GET /stacks/pinned` and `PUT /stacks/pinned` with `{stackId: string | null}`; null unpins. Both are **static paths registered before `/stacks/:id`**, or "pinned" is parsed as a stack id. Free, not `proOnly`.
- The card **renders nothing when nothing is pinned** — no empty slot, no prompt. Home's first screen belongs to reading.
- The pin button is a **sibling** of the card's `<a>`, not a child (a `<button>` inside an `<a>` is invalid HTML and browsers disagree on the click).

### Settings (`/settings`, `/settings/digest`)

One layout vocabulary for every settings surface so each page reads like it was drawn by the same hand.

- **Primitives in `@nevarro/ui`:**
  - `SettingsSection` — single card with consistent header + rule, in the reading-Home card look (`rounded-2xl`, raised `--n-100` surface). `variant="danger"` swaps in a hairline left-edge tint instead of a red wall.
  - `SettingsRow` — label + optional helper + right-side control. Two-column on ≥sm, stacks on mobile. **No destructive row variant** — destructive actions live inside a danger section.
  - `InlineEdit` — single-field text / email / select. Enter saves, Escape reverts, blur saves. **Modal-free for one-field changes.**
  - `KeyCaptureInput` — clean key-capture for shortcut rebinding. Click the chord pill, press a key, Reset restores the factory binding.
- **Shared sections (`apps/web/src/components/settings/SettingsSections.tsx`)** render the canonical sections in order: Profile · Inbox · Reading · Interests · Sound & motion · Digest · Notifications · Shortcuts · Billing · Connections · Feedback · Danger Zone. This is the **single source of truth**, mounted in two frames so both wear the reading-Home look without drift: the standalone **`/settings` page** (`pages/Settings/Index.tsx` — just the back-to-Home link + eyebrow/`Preferences` title header + the hash-scroll deep-link) and the **in-Home Settings space** (`components/home/SettingsSpace.tsx`, reached at `/home?space=settings` via the rail). Both share `max-w-[860px]`. ("Sound & motion" — `id="feel"` — owns the Task 4.13 delight toggles.) Section `id`s stay stable so `/settings#billing` and `/home?space=settings#billing` both scroll.
- **Danger Zone — sign out.** "Sign out" clears this device only. "Sign out everywhere" (`POST /auth/logout-everywhere`, armed `ConfirmButton`) moves `User.tokensValidAfter` forward, so every session and extension token issued so far stops working — the same watermark a password reset uses. The row used to carry that label while clearing only the cookie; don't merge the two back (F-30b).
- **Session signing (F-8).** `utils/tokens.ts` signs ES256 when `JWT_SIGNING_KEY` is set and HS256 under `JWT_SECRET` otherwise; it verifies whatever the keyring allows (`JWT_ACCEPT_HS256`, default on). Callers pass the **config**, not `config.JWT_SECRET` — a bare string still works and means HS256 only, which is what tests use. The search service verifies with `JWT_PUBLIC_KEY` and must not hold `JWT_SECRET` once that is set, because an HMAC verifier can also forge. The key follows the header's `alg` only from that allowlist; never let a token pick its own key. Rollout: `docs/SELF-HOSTING.md` → "Session signing keys".
- **Browser extension tokens** carry a `kind: "extension"` claim and are also checked against `User.extensionTokensValidAfter`. Connections → Browser extension → **Disconnect** (`POST /auth/extension/revoke`) revokes every install without touching web or mobile sessions, and an extension token can't mint its own successor (`POST /auth/extension` 403s it). A token without the claim is a plain session.
- **Danger Zone — account deletion** (`components/settings/DeleteAccountDialog.tsx`) is live: the "Delete account" button opens a confirm dialog that fires `DELETE /auth/me`. The endpoint re-verifies control — the current password for password accounts, an exact email match for OAuth-only accounts (the response now carries `hasPassword` so the client picks the right prompt) — then `prisma.user.delete()` cascades every owned row away (issues the user _shared_ survive with `sharedBy` nulled) and clears the session cookie. Hook: `useDeleteAccount` (drops the cache + nulls `me`); the dialog then navigates to `/`. **Irreversible — no soft-delete/undo and no email-confirmation step** (that would need live outbound mail).
- **Account menu (`apps/web/src/components/home/HomeAccountMenu.tsx`)** is the account chip at the foot of the Home rail (`HomeRail`) — a portaled-to-`<body>` popover (mirrors the old `InboxHeader` menu) with the real avatar + name/email + "Change picture" (`AvatarPickerDialog`), links (Profile, Reading stats, Subscriptions, Billing & spend, Settings), Theme, and Log out. Settings links stay in-Home via `?space=settings`. The rail chip shows the user's picture when one is set and falls back to initials otherwise.
- **Feedback (`id="feedback"`, `components/settings/FeedbackSection.tsx`)** is a **private one-way channel**, not a tracker, and the only feedback entry point on the reading Home — the account menu's "Help & feedback" deep-links to `/home?space=settings#feedback` (it used to be a `mailto:`). Submit an Idea/Bug/Other and that's it: **there is deliberately no submitter-facing history, status, or reply**. A visible `Planned`/`Shipped` status is a roadmap promise the product doesn't make, so the read side was removed — `GET /feedback` is gone, along with `listMyFeedback` / `useMyFeedback` / `MyFeedbackItem`. **Don't reintroduce a submitter-visible tracker without an explicit ask.** Every field on `ProductFeedback` is now private: `handled`, `status` (`RECEIVED`/`PLANNED`/`SHIPPED`/`DECLINED`), and `reply` are admin-only, set from `/admin/feedback` via `PATCH` with any subset of `{handled, status, reply}` — `reply` is an internal note, so the admin UI labels it as one. The legacy `FeedbackDialog` (still mounted on `/inbox`) is unchanged and posts to the same endpoint.
  - **Forwarding.** `POST /feedback` writes the row, then best-effort emails it to `FEEDBACK_INBOX_ADDRESS` (`services/feedback-email.ts` + the `ProductFeedbackEmail` template) with **`Reply-To` set to the submitter**, so answering the notification reaches the user. The env var is **optional**: unset means store-only, no send. The DB row is the source of truth and a send failure is logged and swallowed — a stored submission must never come back as a 500, or the user retries and we collect duplicates. Note `selectEmailTransport` falls back to a logging stub that resolves having sent nothing, so "the request succeeded" is never evidence mail went out.
- **Interests (`id="interests"`, `components/settings/InterestsSection.tsx`)** lets a returning user revise the onboarding topic picks (`user.interests`). It reuses the shared `components/interests/InterestChips.tsx` grid (same chips as the onboarding `InterestPicker`), tracks dirty state against the persisted list, and saves via `useUpdateInterests` (`PUT /auth/interests`) — which invalidates `me` + `recommendations` so the feed re-ranks. Topic taxonomy is `INTEREST_TOPICS` in `@nevarro/api-client` (lowercase category slugs matching the search catalog).
- **Digest sending.** The preference model, the timezone-aware scheduler helper and the email template existed for a long time while **nothing ever sent a digest** — `digest-service.ts` had exactly one consumer, the preview route, so a user could pick a time and days, watch a live preview, and receive nothing. `workers/digest-worker.ts` closes that: a `digest.send` queue swept every 5 minutes (send times carry an arbitrary `sendMinute`, so an hourly tick would land an 08:07 digest at 09:00). `mostRecentSendAt` is the mirror of `computeNextSendAt` and decides who is owed one; `UserDigestPreference.lastSentAt` is the idempotency key. Two rules worth keeping: it **enqueues onto `email.send`** rather than calling the transport, so suppression, hard-bounce handling and retries are not reimplemented; and it **refuses to run at all without `POSTMARK_SERVER_TOKEN`**, because the transport stub resolves as if it sent and sweeping would silently consume every user's digest.
- **The digest never tells a reader how much is waiting, and that is deliberate — do not "restore" a count.** The subject, the dateline, the summary sentence and the body all carried one (`12 new issues — …`, `· 3 unread`, `+7 more in your inbox`); all four were removed 2026-10-16 because a number in a mail list is a measure of how far behind someone is, and a reader who feels behind does not open the mail. It names publications instead. `voice.md` carves email out of the in-app "12 unread" rule for this reason; the in-app counts are unaffected. `unreadCount` **stays as a prop** — nothing prints it, but `digestSummary` asks it whether the body lists everything before the email may claim a reading time, and that is not `!topFiveOnly` (`buildDigestProps` caps at 50 even for a reader who asked for all of them). `apps/api/tests/digest-subject.test.ts` pins both halves.
- **The footer recommendations are dealt, one hand per local day.** `digest-service.ts` used to run its own popularity query — unordered `take`, no synthetic-sender filter, no DOWN-vote exclusion, no time term — so a reader got the same three names forever. It now calls `buildRecommendations` (the Discover ranker) for a 24-deep pool and `rotatingHand` (`services/digest/recommendation-rotation.ts`) picks `(hash(userId) + localDayNumber) % 8`, striding the ranking so every send carries a top, middle and deep pick. **Deterministic, never random** — the preview route and the worker both build these props and a BullMQ retry re-renders, so a random pick would make the preview disagree with the mail that went out. `localDayNumber` reads the local _calendar date_, not a floored instant, or a DST shift collapses two days onto one index.
- **Weekly saved-issues email.** A **second, separate send** — `services/saved-digest-service.ts` + `runSavedDigestSweep` (same file and same 5-minute tick as the daily sweep, run alongside it via `Promise.allSettled` so one failing can't stop the other). It carries only the editions saved in the last 7 days. Off by default. Three things are deliberate and easy to undo by accident: it **reuses `sendHour`/`sendMinute`/`timezone`** from the same preference row (one clock, one class of timezone bug) but keeps its **own `savedWeeklyLastSentAt` watermark** (a shared one would let whichever email sent first suppress the other); a later `ARCHIVED` event **cancels** a save, compared by timestamp so re-saving still counts; and **enabling it stamps the watermark to now**, because `mostRecentSendAt` looks back eight days and a null watermark would fire an email within five minutes of the form promising "Next send: Sunday". The sweep skips an empty week but still advances the watermark. Preview at `GET /digest/saved/preview`; `DigestPreview` takes a `variant="saved"`.
- **Digest page (`apps/web/src/pages/Settings/Digest.tsx`)** still owns its own surface because it pairs the form with a live preview iframe. The form is split into three sub-sections — Schedule (~55 lines), Days (~37), Content (~30) — all well under the 60-line ceiling. Page chrome matches the index.
- **Shortcuts** are owned by `apps/web/src/lib/shortcuts.ts` (`SHORTCUTS` array, `useShortcutBindings`, `resolveChord`). Overrides persist under `nevarro:shortcuts:v1` in localStorage and ride the `storage` event so a rebind on one tab updates the others. `InboxHelpDialog` reads the same registry — **don't hardcode a second copy**.
- **Digest data layer** lives on `@nevarro/api-client` (`getDigestPreference`, `updateDigestPreference`, `getDigestPreview`) and `@nevarro/hooks` (`useDigestPreference`, `useUpdateDigestPreference`, `useDigestPreview`). The legacy `apps/web/src/lib/digest.ts` data layer (which imported a non-existent `api` singleton) has been deleted; `detectTimezone` moved to `apps/web/src/lib/timezone.ts`.

`/subscriptions/:id`, `/folder/:id`, and `/tag/:slug` detail routes don't exist yet — when they ship, run them through the same `SettingsSection` vocabulary so the layout audit stays trivial.

### Notifications (browser web push)

Browser Web Push (VAPID, RFC 8030/8292) alerts a user that **a new edition arrived even when Nevarro is closed**. Opt-in, two gates: a per-account preference _and_ a per-browser subscription.

- **Backend service — `apps/api/src/services/web-push-service.ts`.** Sends are **payload-less "tickles"**: a VAPID JWT (ES256, signed via `jose` — no `web-push` dependency) + an empty POST; the service worker wakes and fetches the issue itself (deliberately skips RFC 8291 payload encryption). Hardened: `ALLOWED_PUSH_HOSTS` allowlist (SSRF guard — `fcm.googleapis.com` / `push.services.mozilla.com` / `notify.windows.com` / `push.apple.com`, https-only); subscribe upserts by globally-unique `endpoint`, unsubscribe + sends are **scoped by `userId`** (no IDOR); 404/410 endpoints are pruned. `notifyUserOfNewIssue` is gated on the user's `notifyOnNewIssues` pref, **best-effort (never throws)**, and the whole module **no-ops without VAPID config** so the API boots unchanged.
- **The trigger wiring is the part that's easy to miss.** A new-edition push fires from **both** issue-creation paths: the web-clip path (`clipsRoutes` `onIssueCreated`, `server.ts`) **and** the inbound-email ingestion worker (`workers/index.ts` passes `onIssueCreated: (userId) => notifyUserOfNewIssue({ prisma, config }, userId)`, threaded through `email-ingestion-worker.js`). **Skipped for auto-archived editions** (sender the user unsubscribed from). If you add another path that persists a `NewsletterIssue` for a user, wire it the same way.
- **Routes — `apps/api/src/routes/notifications.ts`.** `GET /push/web/key` (the VAPID `applicationServerKey`; 503s until configured so the client can hide the feature), `POST /push/web/subscribe` + `/unsubscribe`, `POST /push/web/test` (diagnostic tickle, bypasses the pref gate), `GET /notifications/latest` (newest unread issue → what the SW renders), `GET`/`PUT /settings/notifications`. Models: `WebPushSubscription` (unique `endpoint`) + `UserNotificationPreference.notifyOnNewIssues` (default `false`).
- **Frontend.** Service worker `apps/web/public/sw.js` — on `push`, credentialed-fetches `/notifications/latest` and `showNotification`s the sender + subject; the registered SW URL carries `?api=<base>` so it knows the API origin, and `notificationclick` focuses/opens `/issue/:id`. Plumbing in `apps/web/src/lib/push/web-push.ts` (feature-detect + permission + `PushManager` subscribe) and `use-web-push.ts` (enable / disable / sendTest, drives Settings). The **"Notifications"** section in `Settings/Index.tsx` owns the "Notify on new editions" toggle plus per-browser Enable / Disable / Send test — **Enable flips `notifyOnNewIssues` on**, since opting a browser in implies wanting the alerts.
- **Config & runtime gotchas.** `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` are **optional** (unset = the whole feature no-ops; keypair generator one-liner is in `.env.example`). **The worker process (`pnpm --filter @nevarro/api worker`) must be running** for inbound editions to notify — web clips notify in-process, but inbound email only fires through the ingestion worker. Cross-site production needs the auth cookie as **`SameSite=None`** so the SW's credentialed `/notifications/latest` fetch works with the tab closed (localhost dev is same-site, so it just works).

### Public surface (marketing, auth, share)

The only screens a non-user sees. Owned by the `apps/web/src/pages/marketing/` tree and the `apps/web/src/components/public/` chrome.

- **`/`** routes through `pages/Home.tsx` — authed users get redirected to `/home` (the reading-first Home; the classic `/inbox` stays routable), everyone else sees `LandingPage`. The authed Dashboard moved to `/dashboard`.
- **`PublicChrome`** wraps marketing + share with a sticky logo header, minimal nav (Privacy / Terms / Log in / Get Nevarro, plus a GitHub source link), and a legal footer. Distinct from the authed app shell on purpose — no theme toggle, no in-app nav.
- **Localization (`apps/web/src/lib/i18n/language.tsx`).** Public copy is colocated `{ en, … }` dictionaries read via `useCopy`; **`en` is required and is the fallback**, so pages/strings translate incrementally (`LocalizedCopy<T>` = `{ en: T } & Partial<Record<Lang, T>>`). `SUPPORTED_LANGS` is the source of truth (en, fr, es, de, pt, it, nl, pl, cs, el, sv, tr, ru, uk, vi, id, th, zh, ja, ko today); adding one = add its code + native `LANG_NAMES` entry, then drop its key into whichever dictionaries. The landing (+ nav) is fully translated into all of the above; other public pages (Pricing, **Terms/Privacy** — legal, deliberately not machine-translated) fall back to English until translated. Language auto-picks: stored choice → **IP country** (`GET /geo` reads Cloudflare's `CF-IPCountry`, mapped by `apps/api/src/services/geo-language.ts`) → browser language → English; the `LanguageToggle` `<select>` overrides and persists (`localStorage nevarro:lang`). **RTL languages (ar/he/fa/ur) are mapped in the country table but not in `SUPPORTED_LANGS`** — they need RTL layout work first (follow-up), so those countries fall back to English.
- **Landing** (`/`, `/landing`) leads with a single-sentence hero, an inline-SVG mock of the **spend dashboard** (the differentiator, not the inbox), three feature blocks, a free-and-open-source band where the pricing teaser was. No hero-image fetch — keeps Lighthouse perf intact. Resist the urge to add more.
- **Pricing** — while `PAYWALL` is off (the default) `/pricing` says Nevarro is free and open source, lists every feature with what each account gets, and links the source; it is unlinked from the nav. The Free/Pro plan cards and matrix render only behind `PAYWALL`.
- **Privacy + Terms** — plain-prose policy pages on `@nevarro/ui` `Prose`.
- **AuthShell** (`components/public/AuthShell.tsx`) — split-screen layout for `/login` and `/signup`: rotating brand stat-tile panel on the left (three real product stats, 6s rotation, halts on `prefers-reduced-motion`), form on the right. Panel collapses on mobile.
- **`/s/:token`** (public ShareView) — branded reading view + an unintrusive bottom `ShareReaderBar` that sits in the normal flow (never sticky) so the read is never interrupted. Error / 404 / expired CTAs route to `/signup`.

### Open Graph for shared issues

Per-share OG image + preview HTML so pasting a share link into Slack / iMessage shows a rich preview with the issue title.

- **`GET /shares/:token/og.svg`** — per-share 1200×630 SVG built by `apps/api/src/services/share-og.ts` `buildShareOgSvg`. Subject + sender + domain inline, brand stripe at top. Pure function; xml-escapes hostile subjects; caps the title at three lines with ellipsis. Cached 1h browser, 24h edge. Does **not** increment the user-facing view count.
- **`GET /shares/:token/preview`** — small HTML page built by `buildSharePreviewHtml`. Emits `og:*` + `twitter:card` meta tags pointing at the SVG, plus a `<meta http-equiv="refresh">` + `<link rel="canonical">` back to the SPA `/s/:token`. **This is the URL Share Dialog should copy** when the user picks "Copy link" — crawlers parse the meta tags; real browsers follow the refresh to the SPA reader. The Share Dialog still uses the SPA URL today; swapping to the preview URL is tracked in followups.
- **PNG rasterization is intentionally deferred.** Slack and most modern crawlers accept SVG. When `@vercel/og` or `@resvg/resvg-js` is added later, swap the `Content-Type` on the SVG endpoint to `image/png` without rewriting the builder.
- **No `API_PUBLIC_URL` config** — the preview route derives its base from `request.protocol://request.hostname`. Sufficient until we put the API behind a CDN that needs an override.

### Mobile (Expo) — native feel

The Expo app (`apps/mobile`, expo-router, SDK 54, New Architecture) is tuned to feel platform-native, not just functional parity (Phase 4.12).

- **Navigation.** `app/(app)/_layout.tsx` is a bottom **tab bar** (Inbox / Settings, Ionicons, filled-when-focused). Inbox + reader live in `app/(app)/(home)/` behind a **Stack**, so opening an issue is a real native push (iOS slide / Android `slide_from_right`) with a native header. The inbox shows an **iOS large title** that collapses on scroll — filter chips ride along as the list header (`contentInsetAdjustmentBehavior="automatic"`) so the collapse stays smooth.
- **Swipe actions.** `src/components/SwipeableRow.tsx` (gesture-handler `ReanimatedSwipeable`) commits an action on a decisive swipe. Bindings are user-configurable in Settings and persisted by `src/lib/swipe-prefs.tsx` (secure-store); default right-swipe = Archive, left-swipe = Save. `SwipeActionKind` is the single source of truth there — import it, don't redefine.
- **Bottom sheet.** `src/components/IssueActionsSheet.tsx` (`@gorhom/bottom-sheet`; `BottomSheetModalProvider` in the root layout) is the action menu — long-press a row, or the reader's header overflow button. Save / Snooze / Archive / Unsubscribe.
- **Reader.** `app/(app)/(home)/issues/[id].tsx`: a center tap toggles chrome (header + subject + status bar) via an injected WebView tap listener that ignores scrolls and links; mid-height left/right **edge zones** page to the prev/next issue, computed from the originating list in the query cache (the inbox passes its active `filter` as a route param).
- **Haptics.** `src/lib/haptics.ts` — device-guarded, weight-matched per mutation (Save = success, Archive = medium, Snooze = soft) plus refresh/select. Fire on swipe commit, sheet actions, pull-to-refresh, chrome toggle, prev/next, and filter switch.
- **Platform polish.** Android: `src/lib/elevation.ts` (elevation on Android / soft shadow on iOS), `android_ripple` on rows/buttons/segments, edge-to-edge (`app.json`) honored with `useSafeAreaInsets`. Dynamic type: text scales (font scaling left on); height-constrained controls are capped with `maxFontSizeMultiplier` and the filter row wraps.
- **Splash.** `src/lib/theme.ts` `BRAND_BG` (`#FAF8F5`) matches the launch splash and backs the root view, gates, stack, and every screen container so there's no launch flash; rows/cards stay white for subtle depth.
- **Babel.** `babel.config.js` uses `babel-preset-expo`, which **auto-injects `react-native-worklets/plugin`** for Reanimated 4 when worklets is installed — do **not** add the worklets plugin manually (double registration).
- **Verification.** Mobile is **eslint-ignored** (see `eslint.config.js`) and has no test suite, so `pnpm lint` / `pnpm test` skip it. The gate is `npx tsc --noEmit -p tsconfig.json` run from `apps/mobile`. Expo Go / a device build is the manual bar.

---

## Deployment (Railway)

Runbook: [`docs/DEPLOY.md`](docs/DEPLOY.md). Three Docker services built from
the repo root context: `apps/api/Dockerfile` (Fastify api — runs
`prisma migrate deploy` on boot), `apps/api/Dockerfile.worker` (BullMQ +
Playwright Chromium), `apps/web/Dockerfile` (Vite build served by Caddy,
`VITE_API_URL` baked at build time). Deploys gate on CI check suites via
Railway's GitHub integration.

**The API runs from TS source via `tsx` in production** (`pnpm start`) —
workspace packages export `.ts` entries, so `node dist` can't resolve them.
Don't "fix" start scripts back to `node dist/index.js`; a compiled build is
tracked in `followups/deploy-pipeline-loose-ends.md`.

**Domains — the apex serves the app.** `nevarroapp.com` → `web` (not
`app.nevarroapp.com`), `api.` → api, `search.` → search.
`COOKIE_DOMAIN=nevarroapp.com` covers all three.

**`www` does NOT redirect yet, but the ordering hazard is now cleared** — it still
returns a raw Railway JSON 404 (`x-railway-fallback: true`) because no service
claims the hostname. This line used to claim it 301s, and that was wrong for
months; don't restore that claim until the check below passes.

The two steps had to happen **in that order**, because attaching the domain first
turns the 404 into `www` _serving_ the app — two live origins, which
`scripts/verify-live.sh` §6 fails on purpose. **Step 1 is done:** the Caddy 301
shipped in #618 and is baked into the deployed image (verified at `1e5e8175` and
`75922628`, absent at `08e20bb8` as a control). So the remaining step is safe and
is a single command:

```bash
railway domain www.nevarroapp.com --service web
```

See `followups/www-redirect-404.md` — including the two shell traps that make the
"is the redirect deployed?" check report a false negative (zsh's `:a` modifier
mangling `"$sha:apps/…"`, and `{uri}` as an invalid regex interval to BSD grep).

**The directory is a subdirectory of the apex, never a subdomain** — see
`docs/architecture/decisions/0004-directory-hosting.md`. `verify-live.sh` fails if
a directory path stops serving from the apex or if a directory subdomain starts
resolving.

DNS is on **Cloudflare**
(GoDaddy is registrar only). The apex is proxied, but **`api.` and `search.`
are deliberately DNS-only**: `server.ts` pins `trustProxy` to exactly one hop
and Cloudflare's proxy would add a second, collapsing every client into one
rate-limit bucket. Raising it requires measuring the real hop count first —
`followups/cloudflare-proxy-api-trustproxy.md`.

**That hop count must stay the `trustOneProxyHop` _function_** from
`apps/api/src/trust-proxy.ts` — never the bare number `1`, which reads
equivalent and is not. Fastify 5.12 swapped `proxy-addr` for
`@fastify/forwarded`, and under that resolver a numeric `trustProxy` is ignored:
`request.ip` silently becomes the socket peer — in production, the Railway edge
— so every client on the internet shares one rate-limit bucket. No error, and
the types still check. `apps/api/tests/trust-proxy.test.ts` pins the three
vectors; `rate-limits.test.ts` imports the same function rather than
re-declaring the setting, so neither can go green against a server it does not
mirror.

**`VITE_*` are baked at build time.** Changing `VITE_API_URL` /
`VITE_SEARCH_URL` and restarting the web service does nothing — the old origin
stays compiled into the bundle, silently. Rebuild, then run
`bash scripts/verify-live.sh`, which reads the served asset back and fails if
the production origin isn't in it.

## Branch protection (enabled)

`main` on `Cooksonia-labs/nevarro-archive` is **protected** (enabled 2026-06-14,
after the repo transferred to the org). The repository was `Clarke-inc/nevarro` until
the open-source release on 2026-12-08, when it became `nevarro-archive` and the org was
renamed from Clarke-inc to Cooksonia-labs (the company name is Cooksonia; the bare
`Cooksonia` handle was taken on GitHub). GitHub redirects the old URLs. Merges require all CI status checks to
pass **and** the branch to be up to date (`strict`): `Lint + format check`,
`Typecheck`, `API tests`, `Web tests`, `E2E (Playwright)`,
`A11y (axe + Lighthouse, public routes)`, `Search service tests (Python)`, and
`Docker image (api|worker|web|search)`.

The four Docker contexts were added 2026-08-15. Nothing had ever built a
container image, so the deploy gate opened on code that could not
containerise — two of the four images were in fact broken. Their job `name`
is set explicitly (`Docker image (${{ matrix.name }})`) because an unnamed
matrix job generates a context string containing the Dockerfile path, which
changes when a path does and silently drops the required check. This
exists because out-of-order merges regressed `main` before protection (PR #67
re-merged a stale branch over a newer one and broke the build).

Practical effect: you can't merge a PR until its checks are green and it's
rebased on the latest `main` — so keep finishing/merging one PR before starting
the next, and `git fetch && rebase origin/main` if main moved. To change the
rule set: `gh api -X PUT repos/Cooksonia-labs/nevarro-archive/branches/main/protection --input <body>`.

## When in Doubt

- If a step is ambiguous → **stop and ask.**
- If you're tempted to bundle commits → **split them.**
- If you're tempted to build something on the "Explicitly NOT in Phase 1" list in `docs/PHASE_1.md` → **stop and ask.**
- If conventions change → **update this file in the same PR.**

---

## Follow-ups & Incomplete Work

Anything you leave incomplete, paused, suggested-but-not-done, or carrying
real loose ends after a "completed" task lands as a file in
[`followups/`](followups/) at the repo root.

- Read [`followups/README.md`](followups/README.md) at session start and
  add a row to its table whenever you create a new entry.
- One file per item, kebab-cased, prefixed with the related task number
  when relevant (e.g. `2.2.11-mobile-parity-loose-ends.md`).
- Each file leads with a status banner (`Status: Paused`, `Status: Open`,
  `Status: Unconfirmed`, `Status: Completed YYYY-MM-DD`, etc.), then
  lists what's done, what's not, and the safe-resume sequence.
- Closed follow-ups are **not deleted** — flip the status banner and add
  a one-line "why" so the audit trail survives.
- Treat the folder as the source of truth for "what's still open" —
  trust it over chat history.

## Reference code (`refs/`)

`refs/` contains read-only third-party code for pattern reference during Phase 4 UI work.

- **NEVER edit** anything in `refs/`.
- **NEVER include** `refs/` in grep, find, or glob searches unless I explicitly ask.
- **Only read** a file in `refs/` when I name the exact path in the prompt.

Recommended references per Phase 4 task are listed in `docs/enms-phase-4-plan.md`.
