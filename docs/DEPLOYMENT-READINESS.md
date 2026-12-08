# Deployment readiness

State of the repo against a real Railway deployment. Last verified 2026-08-16.

> **§2 is account-side and this file cannot see it.** The owner confirmed on
> 2026-08-16 that the provisioning below is complete. Nothing in the repo proves
> or disproves that, so **do not read a stale §2 as "still blocked"** — it only
> ever recorded what was known at the time of writing. Verify against the live
> account, or ask, before reporting anything here as outstanding.

The runbook is [`DEPLOY.md`](DEPLOY.md); the day-by-day launch sequence is
[`GO-LIVE.md`](GO-LIVE.md). **This file is the honest register**: what is
proven, what is blocked, and what will fail without saying so.

Read §3 before the first deploy. Every entry in it is a failure with no error
message — the class of problem that costs a day because nothing points at it.

---

## 1. Ready, with evidence

| Area                                     | State | Evidence                                                                                                                                                    |
| ---------------------------------------- | ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| All four images build                    | ✅    | `docker` job in CI builds api, worker, web and search on every PR. Until 2026-08-15 nothing had ever built them, and **two were broken** (§6)               |
| Web bundle carries the production origin | ✅    | Built with production build-args and grepped: `api.nevarroapp.com` present, no `localhost` string in `/srv/assets`                                          |
| API serves under production config       | ✅    | Container booted with production-shaped env against Postgres + Redis: `/ready` → 200 `{"database":"ok"}`                                                    |
| Readiness vs liveness behave correctly   | ✅    | With the database unreachable: `/ready` → 503 `{"database":"fail"}`, `/health` → 200. This is why the platform healthcheck must be `/ready`                 |
| Graceful shutdown                        | ✅    | SIGTERM to the built image logs `shutdown signal received` and exits 0. Previously logged nothing and exited 1                                              |
| Chromium runs in the search image        | ✅    | `playwright.chromium.launch()` renders inside the built image — a build that succeeds but cannot render is a worse trap than one that fails                 |
| Production config guards                 | ✅    | Node and Python both refuse an unsafe production config. Every guard was run against the pre-fix code first and observed to fail                            |
| Topology is in the repo                  | ✅    | `railway.json` beside each service. Was 100% unversioned dashboard state                                                                                    |
| Daily digest actually sends              | ✅    | `digest.send` swept every 5 min, enqueued onto `email.send`. Previously the preference UI, scheduler and template all existed and **nothing ever sent one** |
| AWS Claude works with real credentials   | ✅    | SigV4 via `@smithy/signature-v4` and the standard Node credential chain, or a short-term token. Both surfaces sign under their own service name             |
| Test suites                              | ✅    | API 1150 · web 764 · Python 303 · E2E · public axe 18 · authed axe 23 · visual 46 · Lighthouse ≥0.98. The two axe suites are now deterministic — see §6     |

Migrations apply from empty on every CI run (`pnpm db:migrate` against a fresh
Postgres), which is the strongest available evidence short of a real deploy.

---

## 2. Account-side provisioning — reported COMPLETE 2026-08-16

None of this is code. It cannot be done from the repo, and it cannot be
verified from the repo either.

**Status: the owner reports all of the below as done.** The rows are kept as a
checklist for a rebuild or a second environment, not as a list of blockers.

Two things were checked against live DNS on 2026-08-16 and are worth recording
because they contradict what this file used to assert:

- **Inbound mail runs on Cloudflare Email Routing, not Postmark inbound.**
  `in.nevarroapp.com` answers `MX 4 route1.mx.cloudflare.net` (+ route2/route3),
  which matches `services/email-worker` and its `Email worker tests
(Cloudflare)` CI job. Row 2 below still describes the Postmark design and is
  **out of date**; treat the worker as the source of truth.
- **`api.` / `app.` / `search.nevarroapp.com` did not resolve** at that check,
  while the apex and the MX records did. Expected if the services are still on
  Railway-provided hostnames and the custom subdomains are not pointed yet —
  worth confirming before anyone relies on those names.

| #   | Item                          | Notes                                                                                                                                                                                                                                                                            |
| --- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **DNS for `nevarroapp.com`**  | Nameservers moved to **Cloudflare** (GoDaddy is registrar only). `api.`/`search.` still have no records; the apex serves a **GoDaddy Website Builder placeholder** that answers ~2 of 5 `GET`s and hangs on the rest. Needs the Railway CNAMEs — see [`DEPLOY.md`](DEPLOY.md) §3 |
| 2   | **MX on `in.nevarroapp.com`** | **Closed 2026-08-16** — Cloudflare Email Routing is live on the apex and `in.`. Inbound now depends on the provider wiring (row 3), not on DNS                                                                                                                                   |
| 3   | **Postmark inbound**          | Webhook → `https://api.nevarroapp.com/webhooks/postmark/inbound`, plus `POSTMARK_INBOUND_SECRET` (≥16 chars) on **api and worker**                                                                                                                                               |
| 4   | **Postmark outbound**         | `POSTMARK_SERVER_TOKEN` + a verified sender signature matching `EMAIL_FROM_ADDRESS`, + DKIM/SPF. Treat as required: without it there is no password recovery at all                                                                                                              |
| 5   | **Railway project**           | Postgres + Redis plugins, six services, config-as-code paths, "Wait for CI" on check suites                                                                                                                                                                                      |
| 6   | **R2 bucket**                 | Must **pre-exist** — `ensureBucket` only runs when `R2_ENDPOINT` is set, which it must not be in production                                                                                                                                                                      |
| 7   | **Secrets**                   | `JWT_SECRET` (identical on api, worker **and** search), `EMAIL_UNSUBSCRIBE_SECRET`, `POSTMARK_*`, `TYPESENSE_API_KEY`, VAPID pair. Generators in `.env.example`                                                                                                                  |
| 8   | **pgvector**                  | The initial migration runs `CREATE EXTENSION "vector"` and `"citext"`. Confirm Railway's Postgres supports both, or `migrate deploy` fails and blocks the deploy                                                                                                                 |
| 9   | **AWS Claude (optional)**     | Either set `ANTHROPIC_AUTH_TOKEN` (a short-term key), **or** leave it unset and supply ordinary AWS credentials — requests are SigV4-signed through the standard Node provider chain. `ANTHROPIC_PROVIDER=bedrock\|aws` plus `AWS_REGION`                                        |
| 10  | Optional                      | Google/Apple OAuth redirect URIs, `SENTRY_DSN`, `ANTHROPIC_API_KEY`                                                                                                                                                                                                              |

---

## 3. Silent failure modes — read this before deploying

Each of these produces **no error, no log line and no failed healthcheck**. They
are listed in the order they are likely to cost you time.

1. **`POSTMARK_SERVER_TOKEN` unset → outbound mail silently vanishes.**
   `selectEmailTransport` falls back to a logging stub that _resolves as if it
   sent_, so digests, share emails and feedback forwarding all report success
   and go nowhere. **Password reset is no longer in that list** —
   `/auth/forgot-password` checks `transport.delivers` and returns 503
   `email_not_configured` rather than a 202 promising a link nobody will get.
   Feedback is safe by design (the DB row is the source of truth). Digests and
   share emails are still silent.
2. **`R2_ENDPOINT` copied from `.env.example` → all storage targets nothing.**
   `http://localhost:9000` is a real, valid URL, so it used to pass every check.
   Now guarded — but only for exact `localhost`/`127.0.0.1`.
3. **The worker not deployed → inbound mail is stored and never appears.**
   The API only enqueues; the worker materializes. Mail lands in
   `raw_inbound_emails` with `processedAt = null` and is invisible in the UI.
   Nothing errors. The 5-minute sweeper only runs _inside the worker_.
4. **`SIGNUP_LIVE` defaults to false → publisher signup is inert.** Not set by
   the Dockerfile. `/subscribe` accepts and never subscribes anyone.
5. **`SUSPENDED` does not stop delivery** under the default `INGEST_MODE=master`.
   The edition is still stored globally and fanned out to every ACTIVE
   subscription. Suspension is an attribution switch, not a kill switch.
6. **There is no billing.** Stripe was removed for the beta, so nothing can be
   charged and `PLAN_ENFORCEMENT` must stay `false` — production refuses to boot
   with it on.
7. **`VITE_*` are baked at build time.** Changing them and restarting does
   nothing — only a rebuild changes the bundle.
8. **The search service is browser-facing.** The API degrades gracefully if it
   is down; the browser does not. Discover, "Add newsletters" and the onboarding
   subscription flow break in the UI while the API reports perfect health.
9. **A `.env` inside an image overrides every platform variable.** Fixed on
   2026-08-15 in both directions (`.dockerignore` and `load-env`), but worth
   knowing the failure shape: it also carried `NODE_ENV=development`, which
   disabled `assertProductionReady` — the check that would have caught it.

---

## 4. Accepted risks

- **No staging environment.** First real traffic is production traffic.
- **No edge/L3 protection.** Put Cloudflare in front before traffic that
  matters. If that adds a proxy hop, `trustProxy: 1` in `apps/api/src/server.ts`
  **must** be raised to match, or `request.ip` becomes attacker-controlled again.
- **Rate limiters are per-instance and in-process.** At N replicas every ceiling
  is N×, and all state resets on deploy. Revisit the moment the API runs more
  than one replica.
- **Never load-tested.** The `RATE_LIMIT_*` values are educated guesses.
- **Deploy ordering is unmanaged.** The API migrates on boot; Railway starts
  services in parallel with no dependency edge, so a migration-bearing deploy
  briefly runs the worker and search against the old schema. Harmless on first
  deploy (no traffic); a real consideration for later schema changes.
- **The API runs TypeScript via `tsx`, not a compiled build** — deliberate,
  because workspace packages export `.ts` entrypoints.

---

## 5. Deferred, with the trigger that should reopen each

Every remaining item is a **deliberate** deferral with a trigger that has not
fired — not unfinished work. Nothing here blocks a deploy.

| Item                              | Reopen when                                                                                                                                        |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Move the crawler to its own image | The 3.5 GB worker / Chromium-in-two-images cost starts mattering                                                                                   |
| Compiled API build                | `tsx` startup time or memory shows up in production                                                                                                |
| Search-service reconciliation     | A real inbound edition arrives for a newsletter the crawler already materialized — it creates a second sender row                                  |
| Crawler coverage gate             | After the crawl cron has run. `coverage_report.py` exits non-zero **by design** on the seed-only catalog (12/16 topics) — that is not a regression |

---

## 6. What building the images actually found

Recorded because it is the argument for the CI job that now does it on every PR.
All four were found in a single afternoon by running `docker build`, and none
was visible to a green pipeline:

1. **A developer's `apps/api/.env` was baked into the api and worker images.**
   `.dockerignore` patterns match the full path from the context root, so `.env`
   excluded only the root file. `load-env` then overwrote every Railway variable
   with it — including `NODE_ENV=development`, which disabled every production
   guard. The deploy would have looked healthy and been entirely misconfigured.
2. **The search image did not build at all.** `python:3.12-slim` moved to Debian
   13; `playwright install --with-deps` does not recognise Debian and fell back
   to Ubuntu 20.04 package names that no longer resolve.
3. **Graceful shutdown never ran.** Neither `sh -c` nor `pnpm run` forwards
   SIGTERM.
4. **The worker had no boot guard and no error reporting** — the one process
   handling inbound mail, outbound mail and push was the one not checking its
   own configuration.

And running the suites end-to-end found two more of the same character:

5. **The axe suites were sampling mid-transition**, reporting contrast failures
   for colour pairs that exist in neither theme — and, once frozen, immediately
   surfaced four _real_ n-400-on-page-background text usages (~2.3:1) the flake
   had been averaging away. See `apps/web/e2e-a11y/audit-helpers.ts`.
6. **The digest had never been sent.** A complete preference UI, a
   timezone-aware scheduler, content builders and an email template, with no
   queue, worker or cron anywhere in the repo.
