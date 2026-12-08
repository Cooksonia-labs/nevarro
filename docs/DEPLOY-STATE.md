# Deploy state — verified 2026-08-17

Ground truth for the first Railway deploy, established by running the checks rather
than reading the docs. Read alongside [`DEPLOY-NOW.md`](DEPLOY-NOW.md) — **where the two
disagree, this file is newer**, and it corrects §2 of that runbook.

---

## The answer

| Question                     | Answer                                                              |
| ---------------------------- | ------------------------------------------------------------------- |
| **Commit to deploy**         | **the current tip of `main`** — `64fe5cc` when this was written     |
| **Is the §2 rebase needed?** | **No.** It is already done, and redoing it would reintroduce Stripe |
| **Verified artifact**        | **`3b56c40`** — see below for why the tip is equivalent             |
| **Local gate**               | 5/5 green                                                           |
| **Docker images**            | 4/4 build locally                                                   |
| **Web bundle origins**       | correct                                                             |

**Why "the tip" and not a pinned SHA.** Everything on `main` after `3b56c40` is
`scripts/verify-live.sh` (#379) and this file (#380) — a root-level shell script and a doc.
`docs` is listed in `.dockerignore`, and `apps/api/Dockerfile`, `Dockerfile.worker` and
`apps/web/Dockerfile` copy only `package.json`s, `apps/api`, `apps/web` and `packages`, so
**neither `scripts/` nor `docs/` can enter any image**. The four images built and checked
from `3b56c40` are byte-for-byte what the tip produces.

That equivalence holds for any further docs-or-scripts-only commit, which is why this row
names the tip rather than a SHA that a follow-up edit would immediately invalidate. **It
stops holding the moment something under `apps/`, `packages/`, `services/`, a Dockerfile or
`pnpm-lock.yaml` changes** — at that point rebuild and re-run §2's checks before deploying.

> **Amended 2026-08-20 — "the tip" no longer implies "every merge deploys."**
> This section was written when each service had empty `watchPatterns`, so any push to
> `main` rebuilt all of them; "deploy the tip" and "the tip is what is running" were the
> same statement. Per-service watch patterns are now set (see
> [`followups/railway-watch-patterns.md`](../followups/railway-watch-patterns.md)), so a
> **docs-only or scripts-only commit deploys nothing at all** — no build is queued and no
> service changes.
>
> The equivalence argument above is unaffected and in fact reinforced: such a commit could
> never enter an image, and now it does not even attempt to. What changes is the
> **inference**. Do not read "`main` is at X" as "X is deployed". Read the running image
> from `railway deployment list --json` per service, which is the only place the two are
> guaranteed to agree. `railway redeploy --service <svc> --from-source --yes` forces a
> deploy of the current tip regardless of patterns.

---

## §1 — The rebase question, settled

`DEPLOY-NOW.md` §2 opens with "Step 1 is a rebase, not a provision", on the premise that
`origin/main` and `feat/gemini-provider` each hold half the deploy. **That premise expired
the moment `03c81a0` ("Combine the Gemini/AI work with main for the deployment restart",
**#377**) landed.** Verified against the code on `origin/main`, not the log:

| §2 claim                     | State on `main` | Evidence                                                                       |
| ---------------------------- | --------------- | ------------------------------------------------------------------------------ |
| BullMQ ingest job id         | ✅ fixed        | `inbound-sweeper.ts:56` → `` `ingest-${rawInboundEmailId}` ``                  |
| BullMQ insight job id        | ✅ fixed        | `workers/index.ts:165` → `` jobId: `insight-${issueId}` ``                     |
| `queue-job-ids.test.ts`      | ✅ present      | blob `5160b7e`                                                                 |
| **Producer side too**        | ✅ fixed        | `server.ts:315` calls `ingestionJobIdFor()` — one definition, both sides agree |
| Gemini provider              | ✅ present      | `services/ai/providers/gemini-provider.ts`                                     |
| `GEMINI_API_KEY` in config   | ✅ present      | `config.ts:231`; boot guard at `:473`                                          |
| #369 Stripe removal          | ✅ done         | **zero** `STRIPE_` references in `config.ts`                                   |
| `PLAN_ENFORCEMENT` non-fatal | ✅ coerced      | `config.ts:282-285` `.transform(() => false as const).default(false)`          |
| `services/email-worker/`     | ✅ present      | 15 files                                                                       |

A regex sweep for a `jobId` template containing a colon returns **nothing** across
`apps/api/src` — no colon job id survives anywhere.

### The three "unmerged" branches — none is owed anything

`git cherry` marks are misleading here because #377, #371 and #372 were all **squash**
merges, which change the patch id. Judged by content instead:

- **`feat/gemini-provider`** — its remote is **deleted**; the local tip `30aa5cd` is
  pre-#369. 25 of its 29 files are byte-identical to `main`. For the 6 that differ,
  **`main` is the newer side**. Rebasing or merging it would:
  - reintroduce `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_PAID`,
    `STRIPE_PRICE_PAID_ANNUAL`, `STRIPE_PRICE_GROUP`, `STRIPE_PORTAL_RETURN_URL`,
    `isStripeConfigured()`, `billingRoutes` in `server.ts`, and `stripe@^17.7.0`;
  - turn `PLAN_ENFORCEMENT` back into a **fatal boot check**;
  - **delete** the `.catch()` handler and the `process.on('unhandledRejection')` net from
    `workers/index.ts`.

  **Do not rebase, merge or cherry-pick this branch.** The escape hatch in §2 is moot too
  — both BullMQ fixes are already on `main`.

- **`railway/fix-deploy-310d8f`** — already on `main` as `ab8000e` (#372). `.dockerignore`
  has no `apps/extension` entry, and all three Node Dockerfiles copy
  `apps/extension/package.json`, so `pnpm install --frozen-lockfile` resolves.
- **`feat/remove-apple-signin`** — already on `main` as `581fc12` (#371).
  `AppleSignInButton.tsx` is gone; the README documents the removal.

---

## §2 — What was actually run

Everything below ran in a **clean detached worktree at `3b56c40`**, so the artifact tested
is the artifact that deploys, with no local modifications in the tree. Each command was
redirected to its own log and its exit code read directly — never piped through
`grep`/`tail`, which returns the pipe's status and reports a red suite as green.

| Command                           | Exit | Result                                |
| --------------------------------- | ---- | ------------------------------------- |
| `pnpm install`                    | 0    | —                                     |
| `pnpm typecheck`                  | 0    | whole monorepo                        |
| `pnpm lint`                       | 0    | —                                     |
| `pnpm format:check`               | 0    | —                                     |
| `pnpm --filter @nevarro/api test` | 0    | 119 files, **1178 passed**, 4 skipped |
| `pnpm --filter @nevarro/web test` | 0    | 100 files, **761 passed**, 2 skipped  |

| Image    | Dockerfile                   | Context           | Exit |
| -------- | ---------------------------- | ----------------- | ---- |
| `api`    | `apps/api/Dockerfile`        | repo root         | 0    |
| `worker` | `apps/api/Dockerfile.worker` | repo root         | 0    |
| `web`    | `apps/web/Dockerfile`        | repo root         | 0    |
| `search` | `services/search/Dockerfile` | `services/search` | 0    |

**Web bundle** (built with the real production build args):

- `api.nevarroapp.com` — **present** ✅
- `search.nevarroapp.com` — **present** ✅
- `localhost:3000` / `localhost:8090` / `localhost:5173` / `127.0.0.1` — **zero** ✅

CI is green on `3b56c40` too (run `32075680153`, all 12 jobs, including all four
`Docker image (…)`). That is worth knowing but is **not** a substitute for the local run:
CI builds with `load: false`, so the image is never materialized and **the bundle is never
inspected**. The origin check above is the one thing neither CI nor a healthcheck covers.

---

## §3 — What changed

**One fix. Nothing else was touched.**

**[#379](https://github.com/Cooksonia-labs/nevarro/pull/379) — `fix(scripts): require a port
before calling a bundle origin localhost`** (merged, squash, `df18ac1`)

`scripts/verify-live.sh:115` matched a bare `https?://localhost` and reported
_"a localhost origin is baked into the served bundle"_ against a **correct** production
bundle. The string comes from react-router, which uses `new URL(href, "http://localhost")`
as the base for parsing a relative path, plus an SSR fallback in `createBrowserURLImpl`
that `window.location.origin` overwrites in any browser. Neither is ever a network
origin; both are origin-shaped.

This mattered because §9 of the runbook makes that script the only thing standing between
a restarted-not-rebuilt web service and a silently broken deploy. **A gate that cries wolf
on every good deploy is a gate nobody keeps running** — so the false positive was the worse
of the two failures. Left alone, your first `verify-live.sh` run after a perfectly good
deploy would have come back red.

The new rule requires a **port** (or `127.0.0.1`), red-teamed both ways against the real
1.7 MB bundle and each dev-origin shape:

| Case                              | old         | new  |
| --------------------------------- | ----------- | ---- |
| `http://localhost:3000` (api dev) | FIRE        | FIRE |
| `http://localhost:8090` (search)  | FIRE        | FIRE |
| `http://localhost:5173` (web)     | FIRE        | FIRE |
| `https://localhost:3000`          | FIRE        | FIRE |
| `http://127.0.0.1:3000`           | **pass** ❌ | FIRE |
| `http://127.0.0.1`                | **pass** ❌ | FIRE |
| react-router parse base           | **FIRE** ❌ | pass |
| real production bundle            | **FIRE** ❌ | pass |

Strictly better on both axes: it keeps every real failure the old rule caught, **adds** the
two `127.0.0.1` shapes it missed entirely, and drops the false positive.
`assertProductionReady` already treats `127.0.0.1` as a local hostname, so that gap was
inconsistent with the Node-side guard.

### Explicitly NOT changed

- No `STRIPE_*` variable reintroduced anywhere.
- The API still runs TypeScript via `tsx` in production (`Dockerfile:62`,
  `Dockerfile.worker:49`). Deliberate — workspace packages export `.ts` entrypoints.
- `packages/hooks/src/use-auth.tsx` left exactly as found (see §4).
- No branch or worktree deleted.

---

## §4 — Know before you deploy

Nothing here blocks the deploy. All of it is the kind of thing that costs a day if
discovered live.

1. **`packages/hooks/src/use-auth.tsx` carries an uncommitted `DEV_NO_AUTH` auto-login
   bypass.** Untouched — not staged, not committed. It is hard-gated on
   `import.meta.env.DEV === true` **and** `VITE_DEV_NO_AUTH === 'true'`, and a production
   `vite build` sets `DEV=false`, so it cannot reach a deployed bundle. Never
   `git checkout --` or `reset --hard` that file.
2. **`apps/api/.env`, `./.env` and `services/search/.env` exist locally and are untracked.**
   `.dockerignore` excludes them via `**/.env` + `**/.env.*` with a `!**/.env.example`
   re-include, which is load-bearing because `apps/api/Dockerfile:37` does
   `COPY apps/api apps/api`. Verified present on `main`. Never commit them.
3. **`services/search` has no `.dockerignore`, and the root one does not apply to it** —
   that image builds from its own directory as context. `services/search/.env` stays out
   only because the Dockerfile copies an allowlist (`requirements.txt`, `app/`, `data/`)
   rather than `COPY . .`. Correct today; it would silently start baking a developer's
   `.env` into the search image the moment anyone widens that COPY. Not fixed here because
   it is not currently broken.
4. **`SIGNUP_LIVE` is not baked into the search image.** Its three siblings are
   (`SEMANTIC_ENABLED`, `LIVE_SEARCH_ENABLED`, `LOGO_SWEEP_ENABLED`, plus
   `ENVIRONMENT=production`), so it is easy to assume this one is too. Left unset,
   `/subscribe` accepts requests and subscribes nobody, silently.
5. **`POSTMARK_SERVER_TOKEN` should be treated as required.** Without it
   `selectEmailTransport` returns a logging stub that _resolves as if it sent_ — digests
   and share emails report success and go nowhere.
6. **The worker is not optional.** The API only enqueues; the worker materializes, and the
   5-minute inbound sweeper runs inside it. Without it, mail sits in `raw_inbound_emails`
   with `processedAt = null` and nothing errors.
7. **`VITE_*` are baked at build time.** Changing `VITE_API_URL` / `VITE_SEARCH_URL` and
   restarting the web service does nothing. Rebuild, then run `scripts/verify-live.sh`.
8. **Healthcheck is `/ready`, never `/health`.** `/health` answers 200 unconditionally and
   never touches Postgres. The search service has no `/ready`, so `/health` is correct there.
9. **`api.` and `search.` must stay DNS-only (grey cloud).** `server.ts` pins `trustProxy`
   to exactly one hop; Cloudflare's proxy would add a second and collapse every client
   into one rate-limit bucket.
10. **Deploy ordering is unmanaged** and there is **no staging environment**. First real
    traffic is production traffic.

---

## §5 — Environment variables

Taken from `apps/api/src/config.ts` and `services/search/app/config.py`.

**Required** = the process refuses to start without it.
**Required in production** = a default exists, but `assertProductionReady` /
`assert_production_ready` rejects that default once `NODE_ENV`/`ENVIRONMENT` is
`production`.

### api + worker

Both run the same `config.ts` and the same guard. **Every variable below must be set
identically on both services** unless noted.

| Variable                                                                          | Status                               | Notes                                                                                          |
| --------------------------------------------------------------------------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                                                    | **Required**                         | 🔗 also on `search`                                                                            |
| `REDIS_URL`                                                                       | **Required**                         |                                                                                                |
| `JWT_SECRET`                                                                      | **Required** (≥32)                   | 🔗 **must be byte-identical on api, worker AND search**                                        |
| `WEB_ORIGIN`                                                                      | **Required**                         | 🔗 also on `search`; guard rejects localhost                                                   |
| `POSTMARK_INBOUND_SECRET`                                                         | **Required**                         | guard requires ≥16 in production                                                               |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`          | **Required**                         | 🔗 same four on the `crawl` cron                                                               |
| `NODE_ENV`                                                                        | **Required in prod** = `production`  | default `development` — **arms every other guard**                                             |
| `COOKIE_SECURE`                                                                   | **Required in prod** = `true`        | union-parsed, not `z.coerce.boolean`                                                           |
| `COOKIE_DOMAIN`                                                                   | **Required in prod**                 | default `localhost`; use `nevarroapp.com` to cover all subdomains                              |
| `API_PUBLIC_URL`                                                                  | **Required in prod**                 | default `http://localhost:3000`; 🔗 must equal web's `VITE_API_URL`                            |
| `CLOUDFLARE_INBOUND_SECRET`                                                       | Optional → **set it**                | 🔗 **must equal the email Worker's `INBOUND_TOKEN`**; unset ⇒ the path 401s (closed, not open) |
| `AI_PROVIDER`                                                                     | Optional (`anthropic`)               | set `gemini`                                                                                   |
| `GEMINI_API_KEY`                                                                  | **Required if** `AI_PROVIDER=gemini` | production refuses to boot without it                                                          |
| `AI_MODEL`                                                                        | Optional                             | set explicitly, e.g. `gemini-3.1-flash-lite`                                                   |
| `INSIGHTS_ENABLED`                                                                | Optional (`false`)                   | set `true`; works now that the BullMQ id is fixed                                              |
| `POSTMARK_SERVER_TOKEN`                                                           | Optional → **treat as required**     | unset ⇒ mail silently vanishes (§4.5)                                                          |
| `PORT`                                                                            | Optional (`3000`)                    | Railway injects                                                                                |
| `SEARCH_SERVICE_URL`, `SENTRY_DSN`, `FEEDBACK_INBOX_ADDRESS`                      | Optional                             | guard rejects localhost in `SEARCH_SERVICE_URL`                                                |
| `POSTMARK_WEBHOOK_SECRET`, `EMAIL_UNSUBSCRIBE_SECRET` (≥32), `EMAIL_FROM_ADDRESS` | Optional                             | needed for the full outbound path                                                              |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT`                        | Optional, **all-or-nothing**         | guard fails on half a keypair                                                                  |
| `GOOGLE_CLIENT_ID` / `_SECRET` / `_REDIRECT_URI`                                  | Optional                             | guard rejects a localhost redirect once configured                                             |
| `TYPESENSE_HOST` / `_API_KEY` / `_PORT` / `_PROTOCOL`                             | Optional                             | unset ⇒ BM25 fallback; safe to add later                                                       |
| `INGEST_MODE`, `INBOUND_DOMAIN`, rate-limit + AI tuning knobs                     | Optional                             | all defaulted sensibly                                                                         |

**Do not set:** any `STRIPE_*` (removed in #369) · `PLAN_ENFORCEMENT` (accepted but always
coerced to `false`; remove it from the environment) · `R2_ENDPOINT` (MinIO dev override —
its `.env.example` value is a _valid_ URL, so it silently targets nothing) ·
`ANTHROPIC_API_KEY` alongside `ANTHROPIC_AUTH_TOKEN` (mutually exclusive) ·
`AI_PROVIDER=fake` (production refuses).

### web — build args only, never runtime

| Variable              | Status       | Notes                                                                    |
| --------------------- | ------------ | ------------------------------------------------------------------------ |
| `VITE_API_URL`        | **Required** | `vite.config.ts:6` throws on a production build without it               |
| `VITE_SEARCH_URL`     | **Required** | same guard                                                               |
| `VITE_PUBLIC_APP_URL` | Optional     | unset ⇒ referral links use the page's own origin (correct in production) |

These are **compiled into the JavaScript**. Setting them as service variables does
nothing; they must be Docker build args, and changing one requires a rebuild.

### search

Env var names are the uppercase of the `Settings` fields in `app/config.py`.

| Variable                                                        | Status                    | Notes                                                                                                                                        |
| --------------------------------------------------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `JWT_SECRET`                                                    | **Required in prod**      | 🔗 **identical to api's** — it verifies the same session cookie. The default is the placeholder published in this repo; the guard rejects it |
| `WEB_ORIGIN`                                                    | **Required in prod**      | 🔗 same as api; guard rejects localhost                                                                                                      |
| `DATABASE_URL`                                                  | Optional → **set it**     | 🔗 same Postgres as api; needed to fold in known senders                                                                                     |
| `SIGNUP_LIVE`                                                   | Optional → **set `true`** | **not baked into the image**, unlike its three siblings (§4.4)                                                                               |
| `ENVIRONMENT`                                                   | Baked `production`        | already in the Dockerfile — the guard is armed by default                                                                                    |
| `SEMANTIC_ENABLED`, `LIVE_SEARCH_ENABLED`, `LOGO_SWEEP_ENABLED` | Baked `true`              | already in the Dockerfile                                                                                                                    |
| `PORT`                                                          | Optional (`8090`)         | Railway injects; `CMD` honours `${PORT:-8090}`                                                                                               |
| `TYPESENSE_*`                                                   | Optional                  | unset ⇒ in-memory BM25                                                                                                                       |
| `R2_*`                                                          | Optional                  | only the **crawl** cron reads R2                                                                                                             |

### crawl cron

The `search` environment plus the four `R2_*` values (same as api).

### Values that must match across services

| Value                       | Must be identical on                                |
| --------------------------- | --------------------------------------------------- |
| `JWT_SECRET`                | api · worker · search                               |
| `WEB_ORIGIN`                | api · worker · search                               |
| `DATABASE_URL`              | api · worker · search                               |
| `R2_*` (four)               | api · worker · crawl                                |
| `CLOUDFLARE_INBOUND_SECRET` | api · worker — **and** the Worker's `INBOUND_TOKEN` |
| `API_PUBLIC_URL`            | must equal web's `VITE_API_URL` build arg           |

---

## §6 — Corrections to the existing docs

- **`DEPLOY-NOW.md` §2** — the rebase it prescribes is done (#377) and must not be
  repeated; the branch is now the stale side and carries Stripe. §7's caveat
  ("this section assumes §2 is done") is satisfied: Gemini is on `main`.
- **`DEPLOY-NOW.md` §12** — the last two bullets are stale.
  `railway/fix-deploy-310d8f` is merged (#372), and `AppleSignInButton.tsx` is no longer
  on `main` (#371).
- **`DEPLOYMENT-READINESS.md` §1** — the row asserting "no `localhost` string in
  `/srv/assets`" no longer holds literally. There is exactly one, from react-router, and
  it is benign; the _origin_ check is what matters and it passes. See #379.
