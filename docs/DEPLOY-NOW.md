# DEPLOY NOW — the ordered runbook

**Written 2026-08-16 for the deployment restart.** Execute top to bottom. This
file is self-contained: you should not need to open another doc to get to a live
deployment.

The standing reference docs are still worth reading for the _why_ —
[`DEPLOY.md`](DEPLOY.md) (platform topology), [`DEPLOYMENT-READINESS.md`](DEPLOYMENT-READINESS.md)
(the honest register of what will fail silently), [`TYPESENSE.md`](TYPESENSE.md),
[`RECEIVING-NEWSLETTERS.md`](RECEIVING-NEWSLETTERS.md). Where this file and any
other disagree, **this file is newer**. Two known-stale ones are called out in §1.

---

## §0 — Stop. Three things before any step.

**1. ~~Neither branch is deployable on its own.~~ Resolved — deploy `main`.**

When this file was written (2026-08-16) `origin/main` and `feat/gemini-provider`
each held half of what a working deploy needed, so step 1 was a rebase. **That
is no longer true.** Verified by content on 2026-08-20: both BullMQ job-id fixes,
the Gemini provider and the security work are all on `main`. See §2.

`main` is the deployable branch. Branch from it per change, as normal.

The rest of §1 still describes that 08-16 split accurately as **history** — it is
useful for understanding why the code looks the way it does, and every "lives on
**branch**" row in the §1 table has since landed on `main`. Do not read that
table as a to-do list.

**2. `VITE_API_URL` and `VITE_SEARCH_URL` are baked into the bundle at build
time.** Changing them and restarting the web service leaves the old origin
compiled into the JavaScript with **no error anywhere** — no failed healthcheck,
no log line. Only a rebuild changes it. `scripts/verify-live.sh` is the only
thing that catches this.

**3. The platform healthcheck is `/ready`, never `/health`.** `/health` answers
200 unconditionally and never touches Postgres — deliberately, so a database
blip cannot restart-loop the container. Pointing the platform at it is how an API
with a dead database stayed in rotation serving 500s. `/ready` runs `SELECT 1`
and returns 503 when the database is gone. (The search service has no `/ready`,
so `/health` is correct _there_.)

---

## §1 — What changed, 2026-08-06 → 2026-08-16

| Change                                                            | Lives on               | Why it matters to this deploy                                                                                                          |
| ----------------------------------------------------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `23b6f3d` (#361) AI provider abstraction                          | main                   | `apps/api/src/services/ai/`. `provider-registry.ts` is the only switch on vendor identity in the codebase                              |
| `9449126` Gemini provider                                         | **branch**             | Makes `AI_PROVIDER=gemini` a bootable production config. Adds `@google/genai` → lockfile change → all four images rebuild              |
| `e2adb1a` `gemini-smoke.ts`                                       | **branch**             | Your post-deploy provider check (§7)                                                                                                   |
| `e838eb3` telemetry reports the model that actually ran           | **branch**             | Cost attribution. Without it, AI spend is grouped by a model that was never called                                                     |
| `d18028f` plain-prose prompt                                      | **branch**             | Gemini emits markdown; `AskMessage.tsx` renders `whitespace-pre-wrap` with no parser, so `**bold**` reaches the screen literally       |
| `ce6bab1` AI-surfaces end-to-end smoke                            | **branch**             | Drives the real routes on a real socket — Ask calls `reply.hijack()` for SSE, so `app.inject()` cannot test it                         |
| `eec8514` + `30aa5cd` **BullMQ job ids**                          | **branch**             | ★ see §1a — the highest-urgency item in this list                                                                                      |
| `aed3c48` / `908cfe2` (#366), `72af769` (#367) Cloudflare inbound | branch (at merge-base) | The API half of the Cloudflare mail path                                                                                               |
| `20f28ce` (#368) email worker into the monorepo                   | **main**               | `services/email-worker/` + its CI job. **Absent from the branch entirely** — deploy the branch and there is no worker source to deploy |
| `6d9d432` (#369) security hardening + Stripe removal              | **main**               | Four exploitable defects, one reachable by anyone who can register. Non-negotiable. Also removes billing entirely                      |
| `acdfa46` (#373) hotfix                                           | **main**               | Fixes two regressions introduced by #369 hours earlier — see §1b                                                                       |
| `2f4b41b` (#374) domain cutover                                   | **main**               | The DNS record table (§5) and `scripts/verify-live.sh` (§9). **Not on the branch**                                                     |
| `237b9a4` (#370) readiness correction                             | **main**               | Records that Email Routing MX is live, and that `api.` / `search.` did **not** resolve as of 08-16 15:58                               |

### §1a — The BullMQ fixes. Read this one.

BullMQ rejects a custom `jobId` containing `:` unless it splits into exactly
three parts — it reserves that shape for repeatable jobs — and throws
`"Custom Id cannot contain :"`.

```
ingest:${rawInboundEmailId}   →   ingest-${rawInboundEmailId}
insight:${issueId}            →   insight-${issueId}
```

Why nobody saw it:

- **Insights**: the enqueue is `void`-ed fire-and-forget, so the rejection was an
  unhandled promise. The worker logged `insight worker armed` and then never
  generated a single insight. `INSIGHTS_ENABLED=true` did nothing at all.
- **Inbound mail**: intake stored the raw message, failed to queue it, and
  **answered 200 anyway** — mail durably stored and permanently invisible.
- **The recovery mechanism was broken by the same bug.** `inbound-sweeper.ts` was
  built to recover exactly this failure, but `ingestionJobIdFor` minted the same
  rejected id, so every sweep threw too.
- **CI could not catch it.** Every test on these paths injects a queue double, so
  BullMQ's validator never ran. It fires only once Redis is wired and the worker
  actually boots.

Both bugs are pre-existing on `origin/main` against `bullmq@5.77.2`. The fix
commit says _"no delivery is configured yet, so no real mail has been lost to
this"_ — that was written 08-16 09:28, and by 15:39 #374 recorded Cloudflare
Email Routing MX as **live**. Treat that reassurance as expired.

### §1b — The #373 hotfix, and the `PLAN_ENFORCEMENT` trap

Verified directly in both trees:

- On **`origin/main`**: `PLAN_ENFORCEMENT` is
  `z.union([...]).transform(() => false as const).default(false)` — accepted and
  coerced to `false`. Never fatal.
- On the **branch** (pre-#373): it is still a **fatal boot check** —
  `PLAN_ENFORCEMENT && !STRIPE_SECRET_KEY` refuses to start.

So a stale `PLAN_ENFORCEMENT=true` left in the Railway environment will hard-fail
a deploy of the un-rebased branch, and become silently harmless after the rebase.
**Audit the deployed environment and remove `PLAN_ENFORCEMENT` regardless.**
There is no billing — Stripe was removed in #369 and every `STRIPE_*` variable is
gone from `config.ts` on main.

The other half of #373: the custom `req` log serializer did
`{ ...request, url: scrubUrl(request.url) }`. Spreading a Fastify Request walks
its getters and drags in `raw`, `socket`, `server` and the parsed body — a large
circular object rebuilt and serialised **on the hot path of every request**.

### §1c — Two docs that will mislead you

- **[`GO-LIVE.md`](GO-LIVE.md) Day 2** describes Postmark inbound and tells you
  to add MX `10 inbound.postmarkapp.com`. Inbound runs on **Cloudflare Email
  Routing**. Following it would break working mail DNS. Use §6 here instead.
- **[`AI_ACTIVATION.md`](AI_ACTIVATION.md)** says `gemini` is "registered but
  unimplemented", that `AI_MODEL` is "fallbacks only", and its checklist says
  _"Confirm `AI_PROVIDER` is `anthropic` — gemini is not implemented."_ All three
  were true before `9449126` and are false now. Use §7 here instead.

---

## §2 — Get the code right (before touching Railway)

> **This section used to open with `git checkout feat/gemini-provider && git
rebase origin/main`. Do not do that. `main` is the deployable branch.**
>
> Everything that rebase existed to rescue is already on `main`, verified by
> content on 2026-08-20:
>
> | What                     | Where it is now                                                                                   |
> | ------------------------ | ------------------------------------------------------------------------------------------------- |
> | Gemini provider          | `apps/api/src/services/ai/providers/gemini-provider.ts` — **byte-identical** to the branch's copy |
> | Both BullMQ job-id fixes | `ingestionJobIdFor` at `server.ts:37,306,315` and `inbound-sweeper.ts:55,94`                      |
> | Their regression test    | `apps/api/tests/queue-job-ids.test.ts`                                                            |
>
> Rebasing that branch now would **reintroduce eight `STRIPE_*` variables** and a
> whole billing subsystem (`services/billing/stripe.ts`, `routes/billing.ts`),
> **restore the fatal `PLAN_ENFORCEMENT` boot check** at its `config.ts:433`
> (`if (config.PLAN_ENFORCEMENT && !config.STRIPE_SECRET_KEY) throw`) that #373
> deliberately replaced with a coerce-to-`false`, and **delete the worker's
> `unhandledRejection` handler** (branch 0 occurrences, main 2).
>
> The branch is local-only — it is not on `origin`, so no PR can merge it. This
> paragraph is the only thing that could have put it back into play, which is why
> it is written down rather than deleted.

Start from `main` and branch per change, as normal. Then run the local gate.
Redirect to a log and check `$?` — never
`test | grep | tail`, which returns tail's exit 0 on a red suite:

```bash
pnpm install
pnpm typecheck                    # whole monorepo. NOT `--filter web tsc` — that checks zero files
pnpm lint && pnpm format:check
pnpm --filter @nevarro/api test
pnpm --filter @nevarro/web test
```

Push with `--no-verify` (a plain push looks hung on the slow pre-push test hook),
open the PR, and wait for the **eight required checks**: `Lint + format check`,
`Typecheck`, `API tests`, `Web tests`, `E2E (Playwright)`,
`A11y (axe + Lighthouse, public routes)`, `Search service tests (Python)`, and
`Docker image (api|worker|web|search)`. Branch protection is `strict`, so the
branch must also be up to date with `main`.

`Email worker tests (Cloudflare)` runs on every PR but is **not yet a required
check** — a red worker job cannot block a merge until branch protection is
updated.

> **The escape hatch that used to be here is spent.** It described
> cherry-picking the two BullMQ fixes onto `main` ahead of the Gemini review.
> Both landed; `apps/api/tests/queue-job-ids.test.ts` is on `main` and pins them.

**Before you branch:** `packages/hooks/src/use-auth.tsx` carries an
**uncommitted** `DEV_NO_AUTH` auto-login bypass whose own comment says _"REMOVE
before committing."_ It is hard-gated on Vite's `DEV === true`, so a production
build neuters it — but never stage it, and never `git checkout --` or
`reset --hard` that file.

---

## §3 — Platform topology (Railway)

| Service        | Dockerfile / image           | Root dir          | Config file                          | Healthcheck       |
| -------------- | ---------------------------- | ----------------- | ------------------------------------ | ----------------- |
| `api`          | `apps/api/Dockerfile`        | `/`               | `apps/api/railway.json`              | **`/ready`**      |
| `worker`       | `apps/api/Dockerfile.worker` | `/`               | `apps/api/railway.worker.json`       | none              |
| `web`          | `apps/web/Dockerfile`        | `/`               | `apps/web/railway.json`              | none              |
| `search`       | `services/search/Dockerfile` | `services/search` | `services/search/railway.json`       | `/health`         |
| `crawl` (cron) | same image as `search`       | `services/search` | `services/search/railway.crawl.json` | — (`0 4 * * *`)   |
| `typesense`    | `typesense/typesense:27.1`   | —                 | dashboard only                       | `/health` `:8108` |

Plus the **Postgres** and **Redis** plugins.

- `api` / `worker` / `web` build from the **repo root** (they need the pnpm
  workspace). `search` builds from **its own directory**.
- Point each service's config file at the committed `railway.json` so the
  Dockerfile path, healthcheck and restart policy come from a reviewed file
  rather than dashboard state.
- **The config path is relative to the repo root, not to the service's root
  directory.** This table used to list `railway.json` for `search`, which is what
  you would expect given its root directory is `services/search` — and it is
  wrong. Railway resolves the path from the repo root, finds nothing, and
  **silently falls back to RAILPACK**: no warning, no log line, a build that fails
  with empty output. Measured 2026-08-20 — `railway.json` produced
  `builder: RAILPACK, dockerfilePath: null`; `services/search/railway.json`
  produced `builder: DOCKERFILE, healthcheckPath: /health`.
- **Verify the builder from the finished deployment record, not the in-flight
  one.** The `serviceManifest` snapshot on a `BUILDING` deployment still shows the
  stored defaults; it is only reconciled with `railway.json` once the config file
  has been read. Check after the deploy settles:
  `railway deployment list --service <svc> --json | tr -d '\000-\037'` and read
  `.[0].meta.serviceManifest.build.builder`.
- Settings → **"Wait for CI" → check suites**, so a deploy only starts after CI
  passes on that commit.
- **`worker` needs ≥ 1 GB RAM** (it bundles Playwright Chromium). Keep the
  Playwright queue at concurrency 2.
- **The worker is not optional.** The API only enqueues; the worker materializes.
  Without it, mail lands in `raw_inbound_emails` with `processedAt = null`,
  invisible in the UI, and nothing errors. The 5-minute sweeper runs _inside the
  worker_.
- **Postgres must support the `vector` and `citext` extensions.** The initial
  migration runs `CREATE EXTENSION` for both, and `prisma migrate deploy` runs in
  the api container's CMD — so a failure blocks the deploy, which is the safe
  failure mode.
- **The R2 bucket must already exist.** `ensureBucket` only runs when
  `R2_ENDPOINT` is set, which it must **not** be in production.
- **Deploy ordering is unmanaged.** Railway starts services in parallel with no
  dependency edge, so a migration-bearing deploy briefly runs the worker and
  search against the old schema.

---

## §4 — Environment variables

### api + worker — required to boot

| Variable                                                                    | Value                                                                        |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `NODE_ENV`                                                                  | `production`                                                                 |
| `DATABASE_URL`                                                              | reference the Postgres plugin                                                |
| `REDIS_URL`                                                                 | reference the Redis plugin                                                   |
| `JWT_SECRET`                                                                | 32+ chars (`openssl rand -hex 32`) — **identical on api, worker AND search** |
| `WEB_ORIGIN`                                                                | `https://nevarroapp.com`                                                     |
| `POSTMARK_INBOUND_SECRET`                                                   | ≥ 16 chars in production                                                     |
| `R2_ACCOUNT_ID` / `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | Cloudflare R2                                                                |
| `COOKIE_DOMAIN`                                                             | `nevarroapp.com`                                                             |
| `COOKIE_SECURE`                                                             | `true`                                                                       |
| `API_PUBLIC_URL`                                                            | `https://api.nevarroapp.com`                                                 |

### api + worker — this deploy's additions

| Variable                    | Value                   | Why                                                                                                                                |
| --------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `CLOUDFLARE_INBOUND_SECRET` | ≥ 16 chars              | **Must equal the Worker's `INBOUND_TOKEN`.** Unset ⇒ the path is **closed** (401), not open                                        |
| `AI_PROVIDER`               | `gemini`                | Selects the vendor                                                                                                                 |
| `GEMINI_API_KEY`            | the key                 | Production **refuses to boot** with `AI_PROVIDER=gemini` and no key                                                                |
| `AI_MODEL`                  | `gemini-3.1-flash-lite` | Set it explicitly. `DEFAULT_GEMINI_MODEL` (`gemini-2.5-flash`) exists only so a misconfigured deploy fails against a real model id |
| `INSIGHTS_ENABLED`          | `true`                  | Now actually works — it needs the BullMQ fix from §1a                                                                              |

**Do not set:** any `STRIPE_*` (removed in #369) · `PLAN_ENFORCEMENT` (no billing
provider exists) · `R2_ENDPOINT` (MinIO dev override only) · `ANTHROPIC_API_KEY`
alongside `ANTHROPIC_AUTH_TOKEN` (mutually exclusive).

`assertProductionReady` blocks boot on: `COOKIE_SECURE` not true · localhost in
`COOKIE_DOMAIN` / `WEB_ORIGIN` / `API_PUBLIC_URL` / `R2_ENDPOINT` /
`SEARCH_SERVICE_URL` · placeholder `JWT_SECRET`, `POSTMARK_INBOUND_SECRET` or
`POSTMARK_WEBHOOK_SECRET` · localhost OAuth redirect URIs when the provider is
configured · half a VAPID keypair · `AI_PROVIDER=fake` · `gemini` without
`GEMINI_API_KEY`.

### web — build-time only, and that is the trap

```
VITE_API_URL=https://api.nevarroapp.com
VITE_SEARCH_URL=https://search.nevarroapp.com
```

Both are **required** — `apps/web/vite.config.ts` throws on a production build
without them, so a deployed bundle can never silently fall back to a dev origin.
Optional: `VITE_PUBLIC_APP_URL` pins the origin used in referral links; unset,
they use the page's own origin, which is correct in production.

**Changing either of these requires a rebuild, not a restart.**

### search

`JWT_SECRET` (**same value as api** — it verifies the shared session cookie),
`DATABASE_URL`, `WEB_ORIGIN`, `SIGNUP_LIVE=true`, `SEMANTIC_ENABLED=true`.

`SEMANTIC_ENABLED`, `LIVE_SEARCH_ENABLED`, `LOGO_SWEEP_ENABLED` and
`ENVIRONMENT=production` are baked into the search Dockerfile — but
**`SIGNUP_LIVE` is not**. Left unset, `/subscribe` accepts requests and never
subscribes anyone, silently.

### crawl cron

The search environment plus the four `R2_*` variables (same values as api).

### Optional / feature-gated

`POSTMARK_SERVER_TOKEN` (**treat as required** — see §8) ·
`POSTMARK_WEBHOOK_SECRET` · `EMAIL_UNSUBSCRIBE_SECRET` (**not optional once
`POSTMARK_SERVER_TOKEN` is set — the api refuses to boot without it.** Gmail and
Yahoo require bulk senders to honour one-click unsubscribe; sending while
`/unsubscribe` 503s means recipients report spam instead) · `EMAIL_FROM_ADDRESS` ·
`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_REDIRECT_URI` ·
`APPLE_*` (five vars) · `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` /
`VAPID_SUBJECT` (all-or-nothing) · `SENTRY_DSN` (set on **api and worker**; there
is no browser project — `apps/web/src/lib/sentry.ts` is a deliberate no-op stub) ·
`TYPESENSE_HOST` / `TYPESENSE_API_KEY` / `TYPESENSE_PORT` / `TYPESENSE_PROTOCOL`
(unset ⇒ search falls back to in-memory BM25 and api indexing no-ops, so it is
safe to bring up later).

---

## §5 — DNS and domains (Cloudflare)

DNS is on **Cloudflare** (nameservers `marissa` / `salvador.ns.cloudflare.com`);
GoDaddy is the registrar only.

| Name                    | Service  | Cloudflare proxy |
| ----------------------- | -------- | ---------------- |
| `nevarroapp.com`        | `web`    | Proxied          |
| `api.nevarroapp.com`    | `api`    | **DNS-only**     |
| `search.nevarroapp.com` | `search` | **DNS-only**     |

- **The apex serves the app** — not `app.nevarroapp.com`. One origin, so there is
  no cookie or SEO split between a marketing host and an app host. `www` is a 301
  redirect rule to the apex.
- **Delete the GoDaddy Website Builder A records** on the apex and `www` (they
  point at `172.64.80.1`). They have to go, not be layered over — a proxied A
  record at the apex wins over the flattened CNAME and the placeholder keeps
  serving. As measured on 08-16 the apex answered ~2 of 5 plain `GET`s and hung
  on the rest; `HEAD` hung every time, which is why an earlier probe read as a
  dead origin.
- **Every record must be DNS-only (grey cloud) while Railway issues the
  certificate** — an ACME challenge through Cloudflare's proxy fails. Turn the
  proxy on for the apex afterwards and set SSL/TLS to **Full (strict)**; anything
  weaker accepts a spoofed origin.
- **`api.` and `search.` stay unproxied.** `apps/api/src/server.ts` pins
  `trustProxy` to exactly **one** hop, which is Railway's edge. Cloudflare's proxy
  would add a second. Set too low, `request.ip` resolves to the proxy and **every
  client in the world collapses into a single rate-limit bucket**, so the global
  limiter trips for everyone at once. Set too high, `request.ip` is the caller's
  own `X-Forwarded-For` and IP limiting is decorative. Both directions fail
  silently. Raising it to `2` is a one-line change but must be verified against a
  real request's `x-forwarded-for` chain first — tracked in
  `followups/cloudflare-proxy-api-trustproxy.md`. Accepted cost meanwhile: no
  edge L3/L4 protection on the API, and no `CF-IPCountry`, so `GET /geo` falls
  back to browser language (it already has that fallback).
- **Do not touch the MX records.** Email Routing lives in the same zone as the web
  records. A DNS edit that takes the site live and silently drops inbound mail is
  a trade nobody would accept knowingly — `verify-live.sh` asserts MX is still
  present for exactly this reason.

---

## §6 — Cloudflare inbound email

Cloudflare is a **fourth provider on the existing endpoint**, not a second
ingestion path. The Worker is the transport leg only; account resolution, spoof
handling and storage are unchanged.

```
publisher → Cloudflare Email Routing → email() Worker
          → POST https://api.nevarroapp.com/api/email/inbound?provider=cloudflare
          → handleInboundDelivery → account → stored → BullMQ → worker materializes
```

1. `cd services/email-worker && npm ci`
2. `npx wrangler secret put INBOUND_TOKEN` — **the same value** as the API's
   `CLOUDFLARE_INBOUND_SECRET` (≥ 16 chars). Until both exist the provider 401s,
   by design.
3. Confirm `wrangler.jsonc`: `NEVARRO_API_BASE=https://api.nevarroapp.com`,
   `MAX_MESSAGE_BYTES=26214400` (25 MiB — matches Cloudflare's own inbound
   ceiling), `RELAY_TIMEOUT_MS=15000`.
4. `npx wrangler deploy` — worker name `nevarro-email-worker`. It needs **Node
   22**; wrangler 4 refuses to start below it, which is why its CI job pins 22
   while the rest of the repo is on 20.
5. Cloudflare dashboard → **Email Routing** → add a route that delivers to the
   Worker. This is dashboard/API configuration and cannot be expressed in
   `wrangler.jsonc`.
6. Probe it:
   ```bash
   curl https://<worker-url>/health
   # {"status":"ok","apiBase":"https://api.nevarroapp.com","tokenConfigured":true}
   ```
   `"tokenConfigured":false` means the secret never landed. Mail never arrives
   over HTTP — `email()` is the real entry point — but this answers the first
   question every time inbound looks broken: which API base is this deploy
   pointed at.

**Things that will bite:**

- **Do not add a recipient filter to the Worker.** Under `INGEST_MODE=master`
  (the shipped default) mail lands on one shared address and routes by **sender**
  — there is no `u-XXXXXXXX` token in the recipient to match on. A domain
  allowlist is wrong for the same reason: accounts created before the Nevarro
  rename still hold `@in.flimsi.app` addresses.
- **The Worker permanently rejects on 404/410 only.** Everything else — including
  401 and 400 — throws, which fails the SMTP transaction temporarily and leaves
  the message queued on the sender's MTA to be retried. A bad token is _our_ bug,
  and bouncing a newsletter over our bug loses an edition permanently.
- **`x-nevarro-envelope-to` is load-bearing.** `RCPT TO` is the only trustworthy
  routing target — `To:` may be a list address, a bcc omits it entirely, and a
  per-source alias (`u-XXXX+stratechery@…`) appears nowhere else — **and it is
  half the intake idempotency key**, so losing it collapses a two-recipient
  fan-out onto one row.
- The credential is a **header** (`x-nevarro-inbound-token`), compared in constant
  time. Never a body field: the body is attacker-authored MIME.

---

## §7 — AI activation (Gemini)

> **This section has no prerequisite.** `main` carries the whole surface:
> `apps/api/src/services/ai/providers/gemini-provider.ts`, `GEMINI_API_KEY` in
> `config.ts:242` (boot check at `config.ts:501`), and both smoke scripts under
> `apps/api/scripts/`.
>
> It used to open "this section assumes §2 is done … there is no `GEMINI_API_KEY`
> in `config.ts`". Every clause of that is now false, and following it meant
> rebasing the branch §2 exists to warn you off.

Set on the **api** service, and on **worker** too (insights run there):

```
AI_PROVIDER=gemini
GEMINI_API_KEY=<key>
AI_MODEL=gemini-3.1-flash-lite
INSIGHTS_ENABLED=true
```

- `provider-registry.ts::resolveProvider` is the only vendor switch. Note that
  `AI_PROVIDER` is **not** `ANTHROPIC_PROVIDER` — the latter picks _which
  Anthropic surface_ (first-party / bedrock / aws) and is irrelevant under Gemini.
- **Under Gemini every surface shares one model.** The provider deliberately
  ignores `AIRequest.model` and reads `AI_MODEL`, because forwarding a `claude-*`
  id to Gemini is an instant 404. Insights therefore lose the cheaper
  `ANTHROPIC_MODEL` split — expected, not a bug.
- **TTS stays off.** It needs an OpenAI-shaped `/audio/speech` endpoint that
  Gemini does not provide, so `/audio` 503s until an OpenAI-compatible
  `TTS_API_KEY` is supplied.

Verify:

```bash
pnpm --filter @nevarro/api gemini:smoke        # provider level: synthetic evidence, no DB, no key printed
pnpm --filter @nevarro/api ai-surfaces-smoke   # product level: real DB, real socket, real routes
```

Both are `tsx` scripts rather than vitest cases on purpose — a test that skips
itself when the key is absent reads as green forever.

> **Stack Review trap.** A review only has a corpus when a stack holds subscribed
> senders that published inside the current 7-day UTC-Monday window. An empty
> stack answers **200 with nothing and makes no model call at all** — which is
> indistinguishable from a working one. Seed a stack with a recent edition before
> concluding Stack Review works.

---

## §8 — Outbound email

**Treat `POSTMARK_SERVER_TOKEN` as required, not optional.** Without it
`selectEmailTransport` returns a logging stub that _resolves as if it sent_, so
digests and share emails report success and go nowhere.
`/auth/forgot-password` now returns 503 `email_not_configured` rather than the
false "a reset link is on its way" it used to send to users who would never
receive one — but a launched product where nobody can reset a password is not a
launched product.

Verify a sender domain in Postmark (DKIM + Return-Path DNS records), then set
`POSTMARK_SERVER_TOKEN`, `POSTMARK_WEBHOOK_SECRET`, `EMAIL_UNSUBSCRIBE_SECRET`
and `EMAIL_FROM_ADDRESS`. Test by using "Forgot password" on the live site and
confirming the mail arrives.

---

## §9 — Verification

Run the automated gate first. It turns the launch checklist into something that
exits non-zero:

```bash
bash scripts/verify-live.sh              # or: DOMAIN=… TIMEOUT=… bash scripts/verify-live.sh
```

Six groups: DNS for the apex, `api.` and `search.` · **MX still present** ·
`/ready` returns `"database":"ok"` · **the served bundle actually contains
`api.nevarroapp.com` and no `https?://localhost` origin** (it fetches
`index.html` and follows every entry and modulepreload chunk, because grepping
`index.html` alone would find nothing and pass a broken build) · search `/health`
· `www` 301.

**Run it after every deploy that touches the web service.** It is the only thing
that catches a `VITE_*` change that was restarted instead of rebuilt.

Then the manual half, in order:

1. `curl https://api.nevarroapp.com/ready` → 200 `{"database":"ok"}`. A TLS error
   here usually means Railway has not finished issuing the certificate.
2. Fresh signup at `https://nevarroapp.com` → onboarding → inbox loads. Watch the
   browser console: a CORS error means `WEB_ORIGIN` is stale on the api **or** on
   search.
3. A newsletter arrives and opens with full body rendering. The fastest check
   without waiting for a real send is to upload a saved `.eml` through the tester
   import — it subscribes you to the sender as part of the import, which is
   required, because an edition is stored once globally and fanned out only to
   subscribers who were already subscribed when it arrived. The detector needs a
   score ≥ 50, so a synthetic `.eml` needs `List-Id` or `Precedence: bulk`, and a
   `Fwd:` / `Re:` subject alone costs −30.
4. **Prove the queue drains.** This is the whole point of §1a: confirm the
   `raw_inbound_emails` row gets `processedAt` set and an issue actually appears.
   A 200 from intake proves nothing.
5. Discover returns catalog **and** live web results.
6. A password reset email arrives.
7. The unsubscribe flow completes on one real subscription.
8. Merge a trivial change to `main` → CI green → Railway auto-deploys → the change
   is visible live. **This round-trip is the proof the pipeline works.**

---

## §10 — Silent failure modes

Each of these produces no error, no log line and no failed healthcheck. Ordered
by how likely they are to cost you a day.

1. **`POSTMARK_SERVER_TOKEN` unset → outbound mail vanishes**, reported as sent.
   Digests, share emails and feedback forwarding all succeed and go nowhere.
   Password reset is no longer in that list (it 503s), and feedback is safe by
   design because the DB row is the source of truth.
2. **`R2_ENDPOINT` copied from `.env.example` → all storage targets nothing.**
   `http://localhost:9000` is a real, valid URL. Now guarded, but only for exact
   `localhost` / `127.0.0.1`.
3. **The worker not deployed → inbound mail stored and never appears.** Rows sit
   in `raw_inbound_emails` with `processedAt = null`. The sweeper runs inside the
   worker, so it is absent too.
4. **`SIGNUP_LIVE` unset → publisher signup is inert.** Not set by the search
   Dockerfile, unlike its three sibling flags.
5. **`SUSPENDED` does not stop delivery** under `INGEST_MODE=master`. The edition
   is still stored globally and fanned out to every ACTIVE subscription.
   Suspension is an attribution switch, not a kill switch.
6. **`VITE_*` are baked at build time** — restart ≠ rebuild.
7. **The search service is browser-facing.** The API degrades gracefully when it
   is down; the browser does not. Discover, "Add newsletters" and the onboarding
   subscribe step all break in the UI while the API reports perfect health.
8. **A `.env` inside an image overrides every platform variable.** Fixed in both
   directions on 08-15 (`.dockerignore` matches from the context root, so a bare
   `.env` excluded only the root file). The one that shipped also carried
   `NODE_ENV=development`, which disabled `assertProductionReady` — the check that
   would have caught it. Note `apps/api/.env` still exists locally.
9. **A BullMQ `jobId` containing `:` throws on enqueue** — and a `void`-ed
   enqueue swallows it while intake still answers 200 (§1a).
10. **An empty Stack Review answers 200 with no model call** (§7).

---

## §11 — Rollback

- **Services**: redeploy the previous image per service in Railway.
- **Schema**: migrations are forward-only. Rolling back the api image across a
  schema change leaves old code on a new schema — a rollback that crosses a
  migration needs a hand-written down migration.
- **DNS**: the GoDaddy builder site stays in the account, so pointing back is a
  record edit, not a rebuild.
- **Worker**: `npx wrangler rollback` from `services/email-worker`.

---

## §12 — Known gaps and accepted risks

- **No staging environment.** First real traffic is production traffic.
- **Rate limiters are per-instance and in-process.** At N replicas every ceiling
  is N×, and all state resets on deploy. Revisit the moment the API runs more
  than one replica.
- **Never load-tested.** The `RATE_LIMIT_*` values are educated guesses.
- **The API runs TypeScript via `tsx` in production**, deliberately — workspace
  packages export `.ts` entrypoints, so a plain `node dist/index.js` cannot
  resolve them. Do not "fix" this.
- **`trustProxy` is pinned at one hop**, which is why `api.` and `search.` are
  grey-cloud and why there is no edge DDoS protection on the API yet.
- **The email worker's CI job is not a required check yet.**
- **Deploy ordering is unmanaged** (§3).
- **`origin/railway/fix-deploy-310d8f`** is unmerged and removes the
  `apps/extension` exclusion from `.dockerignore`. The branch name suggests a
  concrete Railway deploy failure was being debugged — **first suspect if a
  Railway build fails on `pnpm install --frozen-lockfile`.**
- **`origin/feat/remove-apple-signin`** is unmerged. If the launch plan is
  "Google only", `AppleSignInButton.tsx` is still on `main`.
