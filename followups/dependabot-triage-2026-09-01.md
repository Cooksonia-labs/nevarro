# Dependabot triage — 103 open alerts, 2026-09-01

**Status: Superseded 2026-09-07 — the board was drained to zero. Everything
below is still true and still worth reading, but it is no longer the policy.**

> **Update 2026-09-07 — all 60 then-open alerts were closed, on request.** The
> posture below decides what to fix by _reachability_; this sweep decided to fix
> everything that had a fix. Not because the reachability analysis was wrong — it
> was re-checked and held — but because a board with 60 unreachable rows on it is
> where the 61st, reachable one hides. `linkify-it` was found by hand exactly once;
> nobody should have to do that twice.
>
> Landed as four PRs, counts verified against the alerts API after each merge
> rather than inferred from the diff (60 → 57 → 55 → 2 → 0):
>
> - **#467** — `@mozilla/readability` 0.5.0 → 0.6.0, api + extension (3).
>   Dependabot's #469 was closed as a broken subset: it edited only
>   `apps/extension/package.json`, so `--frozen-lockfile` failed 9 of 12 jobs.
> - **#553** — 21 transitive packages pinned via `pnpm.overrides`, plus a direct
>   `vite` bump in `apps/web` (50). Version-scoped keys (`ws@6/@7/@8`,
>   `brace-expansion@1/@2/@5`, `rollup@2`, `esbuild@0.28`, `@xmldom/xmldom@0.7/@0.8/@0.9`)
>   keep copies that must stay on separate majors apart.
> - **#551** — `fastify` 5.8.5 → ^5.12.1 (2). **Read this one.** Dependabot's #474
>   was closed rather than merged: 5.12 swapped `proxy-addr` for
>   `@fastify/forwarded`, under which a _numeric_ `trustProxy` is silently ignored,
>   so `trustProxy: 1` degraded to `false` and `request.ip` became the socket peer
>   — in production, the Railway edge, i.e. one rate-limit bucket for every client
>   on the internet. `apps/api/src/trust-proxy.ts` now owns the function form and
>   `apps/api/tests/trust-proxy.test.ts` pins the derivation.
> - **#554** — `nodemailer` 8 → 9 and `uuid` 7/8 → 11 (2), split out as the two
>   majors most likely to break.
>
> **Three could not be patched and were dismissed, not fixed** — no fixed version
> exists at any release: `image-size` ×2 (#89/#90, `<= 2.0.2`, via `metro` ←
> `expo`, `apps/mobile` only) and `extract-zip` ×1 (#91, `<= 2.0.1`, via
> `@puppeteer/browsers` ← `lighthouse` ← `@lhci/cli`). Each carries the dependency
> path in its dismissal comment. **The `apps/mobile` gate below still stands** —
> re-open those the day a mobile build ships.
>
> What did _not_ change: `.github/dependabot.yml` still runs security-only, and
> the reason overrides are the mechanism (Dependabot cannot fix a transitive; its
> jobs run `allowed-updates: direct` with `update-subdependencies: false`) is the
> same one recorded in the 2026-09-02 note below.

**Original status: Open — most deliberately not implemented.** One was fixed
(react-router, PR #455). The rest are recorded here with the precondition that
makes each harmless, so nobody re-derives this in three weeks.

> **Update 2026-09-02 — four more are now fixed, for a reason unrelated to
> reachability.** `js-yaml`, `deepmerge-ts`, `ip-address` and `tmp` were raised to
> non-vulnerable versions via `pnpm.overrides` in the root `package.json`.
>
> The reachability analysis below still stands — none of them was reachable, and
> that is not why they were fixed. They were fixed because **Dependabot could not
> process them and the update jobs were erroring**, so four "Dependabot Updates"
> runs failed on every push to `main`. Three (`/apps/extension`) died with
> `security_update_not_possible` — all four packages are transitive, and those jobs
> run `allowed-updates: direct` with `update-subdependencies: false`, so Dependabot
> was asked to fix a sub-dependency it may not touch. The fourth (`/.`) died on
> `tmp` with `unknown_error`.
>
> A permanently-failing security pipeline is its own problem: while those jobs
> error, Dependabot opens **no** security PRs for the packages involved, so a
> future genuinely-reachable advisory in the same tree would be silent. Fixing the
> versions was cheaper than teaching the config to skip them, and unlike an
> `ignore:` condition it removes the vulnerable code rather than hiding it.
>
> `deepmerge-ts` 7→8 is a major that lands on the inbound-email path
> (`html-to-text` under `mailparser`), taken because `html-to-text@10.0.1` already
> depends on `deepmerge-ts ^8.0.1`. `tmp` 0.0.33/0.1.0 → 0.2.7 crosses two majors
> under `@lhci/cli`, which backs the required Lighthouse check — that gate was run
> in full and passes.

## Counts

| Bucket                            | Count   | Meaning                                                                       |
| --------------------------------- | ------- | ----------------------------------------------------------------------------- |
| **A** — blocks a user             | **0**   | Nobody signing up this week is harmed, locked out, or exposed by any of these |
| **B** — degrades the first week   | **1**   | react-router client-side DoS — fixed in #455                                  |
| **C** — no user impact this month | **102** | Preconditions below                                                           |

Read the counts as a statement about _reachability_, not about severity. The raw
severities are 2 critical / 53 high / 35 medium / 13 low, and both criticals are
in bucket C.

## Method — and why Dependabot's own `scope` field is not the discriminator

Dependabot reports 61 alerts as `runtime` scope. That number is meaningless here:
`pnpm-lock.yaml` is one flat lockfile for the whole monorepo, so "runtime" covers
build tooling, the Expo app, and the extension alongside the API's real
dependencies.

What was used instead, per alert:

1. **Is the package in the production dependency closure of a deployed
   artefact?** Measured with `pnpm --filter <ws> list --prod --depth Infinity`,
   resolving each path's `package.json` to a concrete `name@version`. The api
   closure is 395 packages; the web closure was checked separately because the
   web artefact is a _static bundle_, not `node_modules`.
2. **Does the installed version actually fall in the advisory's range?** Several
   alerts match a copy that exists in the lockfile but not in any production
   closure.
3. **Is the vulnerable code path called, with attacker-influenced input?**

Deployed artefacts are `api`, `worker`, `web`, `search` (Python — no npm), `crawl`,
and the Cloudflare `email-worker`. `apps/mobile` and `apps/extension` are **not
deployed**: there is no Railway service and no store build in the pipeline.

Of 25 distinct flagged packages, exactly **7** are in the api production closure
(`undici`, `ws`, `fast-uri`, `nodemailer`, `find-my-way`, `esbuild`,
`deepmerge-ts`) and **1** in the web bundle (`react-router`).

## Bucket B — fixed

**react-router 7.15.1 → 7.18.3** (5 alerts, PR #455). The only flagged package
that reaches a user's browser. Four of its five advisories need RSC or SSR mode,
which a static Vite SPA does not run; the open-redirect one is mitigated by
`safeInternalPath` (below). The fifth — unauthenticated DoS via inefficient route
matching — does execute client-side, so a crafted link could hang a visitor's tab.
That is what the bump closes.

## Bucket C — preconditions

### `undici` ×19 (pnpm-lock) — high/medium/low

**Precondition: the npm `undici` package is never imported.** `grep` for
`from 'undici'` / `require('undici')` across `apps`, `packages` and `services`
returns nothing. The API's `fetch` is Node 20's **built-in** global — a different,
Node-bundled copy patched by Node releases, not this one. The npm copy at 7.25.0
exists only because `jsdom` (pulled by `isomorphic-dompurify`, used for
server-side HTML sanitisation) declares it, and jsdom only exercises undici when
constructed with `resources: 'usable'`, which nothing here does.

Seven of the 19 additionally match only a `< 6.x` range, and no 6.x copy exists
in the api production closure at all.

### `ws` ×3 — high

**Precondition: two of the three ranges match no installed copy, and the third
reaches only a provider that is switched off.** Installed is `ws@8.20.1`; the
`>= 6.0.0, < 6.2.4` and `>= 7.0.0, < 7.5.11` advisories do not apply. The third
(`>= 8.0.0, < 8.21.0`) does, but `ws` arrives via `@google/genai`, which uses it
only for the Live bidirectional-streaming API. Nevarro's Gemini provider is
text-generation only, and **`AI_PROVIDER` and `GEMINI_API_KEY` are both unset on
the production api service** — the provider never constructs.

### `fast-uri` ×3 — high

**Precondition: no route input is ever parsed by it.** `fast-uri@3.1.2` arrives
through Fastify's `ajv` stack. Request validation in this codebase is **zod**, not
JSON-schema, so ajv's `format: uri` is not applied to any route body or query. The
place a host-confusion parse _would_ matter — the SSRF guard — uses WHATWG
`new URL()` (`apps/api/src/services/url-guard.ts:72`), not fast-uri.

### `find-my-way` ×1 — high

**Precondition: the advisory is HTTP/2-only and the API serves HTTP/1.1.** The
summary is "find-my-way: DDoS with HTTP2". `grep -n http2` across `apps/api/src`
returns nothing; `Fastify({…})` in `server.ts` is constructed without `http2: true`,
so the HTTP/2 router path never executes.

### `nodemailer` ×1 — high

**Precondition: Nevarro never sends through nodemailer.** Outbound mail is Postmark
over `fetch` (`services/email-transport.ts`); nodemailer is a transitive of
`mailparser`, used for _inbound_ MIME parsing. The advisory concerns the
message-level `raw` option bypassing `disableFileAccess`/`disableUrlAccess` — a
**sending** feature that has no call site here.

### `esbuild` ×1 — low

**Precondition: the vulnerable surface is `esbuild serve`, which is never
started.** The advisory is "arbitrary file read when running the development
server". `esbuild@0.28.0` is in the api production closure only because the API
runs from TS source via `tsx` (see `docs/DEPLOY.md`), and tsx uses esbuild's
_transform_ API. No dev server is started in any container.

### `deepmerge-ts` ×1 — high

**Precondition: it only ever merges configuration, never user input.** Stack
exhaustion on recursive object graphs, reached via `@prisma/config` (merges Prisma
config at startup) and `html-to-text` (merges its own options object). Neither
takes a caller-supplied graph.

### `apps/mobile` transitives — `@xmldom/xmldom` ×5, `tar` ×6, `shell-quote` ×2, `image-size` ×2 — incl. 1 critical

**Precondition: `apps/mobile` has no deployed artefact.** All four resolve through
`expo` / `react-native` under `@nevarro/mobile`. There is no mobile Railway service
and no app-store build in the pipeline; CLAUDE.md records that mobile is
eslint-ignored and has no test suite, and its only gate is a local `tsc --noEmit`.
Nothing in that tree is executed by anything a user reaches. **This is the bucket
to re-open the day a mobile build ships.**

### Dev/build tooling — `brace-expansion` ×9, `js-yaml` ×6, `postcss` ×4, `ip-address` ×3, `vite` ×2, `tmp` ×2, `rollup`, `uuid`, `extract-zip`, `decode-uri-component`, `body-parser`, `@babel/core` — incl. 1 critical (`shell-quote`, above)

**Precondition: absent from both production closures — verified 0 hits in each.**
These are eslint, `@lhci/cli` (Lighthouse), Tailwind/PostCSS, Vite and Rollup. They
run on a developer machine and in CI, never in a container serving traffic. Note
`vite@8.0.13` does fall in its advisory range, but the emitted artefact is static
files; Vite itself is not shipped.

### `services/email-worker` ×20 (undici ×16, ws ×2, sharp, esbuild)

**Precondition: the package has `"dependencies": {}` — zero runtime
dependencies.** Every flagged package is a devDependency of `wrangler` or
`vitest`. The deployed Worker bundle contains only `src/`, whose sole import is
`./address`. Nothing here reaches the Cloudflare runtime.

This is also why **PR #431 should not be merged to clear these** — see
`followups/email-worker-vitest-pool-workers-0.22.md`. The bump is a breaking test
harness migration (`./config` and `defineWorkersConfig` are removed from the
0.22.0 export map) against the suite that guards inbound ingestion, and it closes
no runtime exposure. #432 was closed as a byte-identical duplicate of #431.

### `apps/extension` ×1 — `@mozilla/readability`, low

**Precondition: the extension is not deployed.** No store listing, no build in the
pipeline. It is also absent from both production closures.

## What this triage did _not_ cover

- **Only npm/Dependabot.** The Python `search`/`crawl` services have no Dependabot
  ecosystem configured here, so their dependencies were not audited at all.
- **GitHub code scanning is off** for this repository (`403: Code Security must be
enabled`), so there is no first-party-code alert set to triage alongside this one.
- Reachability was established by import graph and configuration, not by running
  an exploit against any of them.

## The one thing that genuinely blocks a user

Not in this list, because Dependabot cannot see it: **`POSTMARK_SERVER_TOKEN` is
unset on every Railway service**, so `POST /auth/forgot-password` returns **503 in
production**. Anyone who forgets their password is permanently locked out with no
self-service recovery. That is the only true bucket-A item on the board.
