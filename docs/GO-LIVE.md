# GO-LIVE — owner checklist

> **Superseded in part, 2026-08-16.** [`DEPLOY-NOW.md`](DEPLOY-NOW.md) is the
> current ordered runbook and it is self-contained — use it for the actual
> deploy. Two things in this file are out of date and would cost you:
> Day 2's **Postmark inbound** block (inbound runs on **Cloudflare Email
> Routing**; adding `10 inbound.postmarkapp.com` would break working mail DNS —
> see `DEPLOY-NOW.md` §6), and the code-state claims below, which predate the
> security hardening, the Gemini provider and the BullMQ fixes.
> This file remains useful as the account-side sequencing.

**Written 2026-07-01 after a full repo health audit.** The code side is done and
verified; every step below is account-side work only you can do. Do them in
order — each day's block unlocks the next. Env-var tables live in
[`DEPLOYMENT.md`](../DEPLOYMENT.md) and [`docs/DEPLOY.md`](DEPLOY.md); this doc
is the sequencing and the verification steps.

## What's already verified (don't redo)

- All branches merged into `main` (`67864f1`); no stranded work anywhere.
- Typecheck 8/8 projects, api 385 tests, web 267 tests, search 93 tests,
  `pnpm build` — all green. CI on `main` green (billing block resolved).
- Newsletter ingestion proven end-to-end locally: `.eml` → watcher → queue →
  worker → detector → issue visible in the demo inbox via the API.
- Dockerfiles for all four services, migrations-on-boot, prod-config fail-fast
  guard, health checks — all in place.
- There is **no billing**. Stripe was removed for the beta (nothing is charged,
  no payment provider is wired up), so `PLAN_ENFORCEMENT` must stay `false` —
  production refuses to boot otherwise, because gating would lock paid features
  with no way for anyone to unlock them.

**The blocker (updated 2026-08-16):** `nevarroapp.com` is registered at GoDaddy
but its **nameservers now point at Cloudflare**, and Cloudflare **Email Routing
is live** — MX on both the apex and `in.nevarroapp.com` resolve to
`route{1,2,3}.mx.cloudflare.net`. So the "no MX at all" blocker below is closed;
what remains on the mail side is the inbound provider wiring, not DNS.

What is still missing is the **web side**:

- `api.` / `search.` / `app.nevarroapp.com` have **no records** — nothing
  resolves.
- The **apex serves a GoDaddy Website Builder "launching soon" placeholder**
  ("your next technological innovation launching soon"), proxied through
  Cloudflare to GoDaddy's origin. It is also **flaky** — measured 2 of 5 plain
  `GET`s succeeding and the rest hanging past 25s, and `HEAD` hangs every time.
  A visitor typing the domain today mostly gets a spinner, which is worse than
  a clean failure.

Replacing that placeholder with the real app is what the domain cutover does.
The builder site stays in the GoDaddy account — only DNS changes, so pointing
back is a record edit.

---

## Day 1 — Railway staging shakeout (no domain needed)

Goal: the whole stack running on `*.up.railway.app` URLs.

- [ ] railway.com → **New Project** → add the **PostgreSQL** and **Redis** plugins.
- [ ] Create the four services from `Cooksonia-labs/nevarro` per the table in
      `DEPLOYMENT.md`: `api`, `worker`, `web`, `search`. On each: enable
      **"Wait for CI"**; healthcheck **`/ready`** on `api` (not `/health` — it
      answers 200 with a dead database) and `/health` on `search`.
- [ ] Set env vars from the `DEPLOYMENT.md` tables. Watch the three traps:
  - `JWT_SECRET` must be **identical** on `api`, `worker`, and `search`.
  - `worker` needs **≥ 1 GB RAM** (bundles Playwright Chromium).
  - For the staging shakeout, point `WEB_ORIGIN` / `VITE_API_URL` /
    `VITE_SEARCH_URL` at the generated `*.up.railway.app` URLs and leave
    `COOKIE_DOMAIN` **unset** (the nevarroapp.com value breaks cookies on railway.app hosts).
- [ ] You'll need **Cloudflare R2** credentials (`R2_ACCOUNT_ID` / keys /
      `R2_BUCKET`) — the api won't boot without them. Create the bucket if you
      haven't.

**Verify Day 1:** `https://<api>.up.railway.app/health` returns 200; the web URL
loads; you can sign up, complete onboarding, and browse Discover. Migrations
apply automatically on api boot — a failed migration blocks the deploy (that's
the safe failure mode).

---

## Day 2 — DNS + domains + inbound email (newsletters start working here)

Goal: real domains, and mail to `u-…@in.nevarroapp.com` actually arrives.

- [x] DNS is on **Cloudflare** (GoDaddy remains the registrar). Confirm with
      `dig NS nevarroapp.com` → `marissa`/`salvador.ns.cloudflare.com`.
- [ ] **Delete the GoDaddy Website Builder records** on the apex and `www`
      (they point at `172.64.80.1`). They have to go, not be layered over — a
      proxied A record at the apex wins over the flattened CNAME, and the
      placeholder keeps serving.
- [ ] Railway → Networking: add custom domains `nevarroapp.com` → `web`,
      `api.nevarroapp.com` → `api`, `search.nevarroapp.com` → `search`; add the
      CNAMEs Railway shows you in Cloudflare, **DNS-only (grey cloud)** so the
      certificate can be issued. Proxy the apex once it is. Full record table
      and the reason `api.`/`search.` stay unproxied: [`DEPLOY.md`](DEPLOY.md) §3.
- [ ] Flip the env vars to production values: `WEB_ORIGIN=https://nevarroapp.com`,
      `API_PUBLIC_URL=https://api.nevarroapp.com`, `VITE_API_URL` / `VITE_SEARCH_URL`
      to the real domains, `COOKIE_DOMAIN=nevarroapp.com`, `COOKIE_SECURE=true`.
      (The api fails fast on boot if these still point at localhost — intended.)
- [ ] **Inbound mail — Cloudflare Email Routing, not Postmark.** The MX records
      on the apex and `in.nevarroapp.com` already point at
      `route{1,2,3}.mx.cloudflare.net` and are live. **Do not add
      `10 inbound.postmarkapp.com`** — it would break working delivery. What
      remains is the provider wiring: deploy `services/email-worker`, set
      `wrangler secret put INBOUND_TOKEN` to the same value as the API's
      `CLOUDFLARE_INBOUND_SECRET`, and add an Email Routing route pointing at the
      Worker. Full steps: [`DEPLOY-NOW.md`](DEPLOY-NOW.md) §6.
      (`POSTMARK_INBOUND_SECRET` is still required to boot the api — it gates the
      Postmark adapter, which stays available as an alternate provider.)
- [ ] Add a Cloudflare Redirect Rule: `www.nevarroapp.com/*` →
      `https://nevarroapp.com/$1` (301). The apex is the app; `www` must not be
      a second live origin, or cookies and search indexing split across two.
- [ ] **Rebuild the web service** after setting `VITE_API_URL` /
      `VITE_SEARCH_URL` — they are baked into the bundle at build time, so
      changing them and restarting leaves the old origin compiled in with no
      error anywhere. Then run `bash scripts/verify-live.sh`, which reads the
      served asset and fails if the production origin is not actually in it.

**Verify Day 2:** the shipped default is `INGEST_MODE=master`, which routes by
**sender**, not by recipient — the per-user `u-…@in.nevarroapp.com` address is
internal plumbing and mail addressed to it is not what makes an edition appear.
(This section previously described forwarding-mode behaviour, which has not been
the default since the master-ingestion migration. See
`docs/RECEIVING-NEWSLETTERS.md`.)

So: subscribe in-app to one real (free) newsletter, then confirm its next
edition lands in your inbox. An edition is stored once globally and fanned out
to that sender's active subscribers, so you must be subscribed _before_ it
arrives. For an immediate check without waiting for a send, upload a saved
`.eml` via the tester import — it subscribes you to the sender as part of the
import for exactly this reason.

---

## Day 3 — outbound email, sign-in providers, billing, monitoring

Mostly optional — each feature 503s or hides gracefully until configured.

**Postmark outbound is the exception: treat it as required.** Without
`POSTMARK_SERVER_TOKEN` there is no password recovery at all. `/auth/forgot-password`
now returns 503 rather than the false "a reset link is on its way" it used to
send to users who would never receive one — but a launched product where nobody
can reset a password is not a launched product.

- [ ] **Postmark outbound** (password reset, unsubscribe confirmations, digests):
      verify a sender domain in Postmark (DKIM + Return-Path DNS records), then
      set `POSTMARK_SERVER_TOKEN`, `POSTMARK_WEBHOOK_SECRET`,
      `EMAIL_UNSUBSCRIBE_SECRET`, `EMAIL_FROM_ADDRESS`. Test: use
      "Forgot password" on the live site and confirm the email arrives.

      **Three of the four are set and mail is going out** (checked 2026-10-09 on
      `api` and `worker`): `POSTMARK_SERVER_TOKEN`, `EMAIL_UNSUBSCRIBE_SECRET`
      and `EMAIL_FROM_ADDRESS` are all present, the digest sweep runs past its
      Postmark gate every five minutes, and a real digest was delivered that
      morning (`email sent`, 12:00 UTC). The box stays unticked because its own
      test — a reset email received in a real inbox — has not been run, and
      because of the fourth variable:

      **`POSTMARK_WEBHOOK_SECRET` is not set, so every outbound event callback
      is rejected.** `POST /webhooks/postmark/events` returns
      `503 Outbound event webhook not configured` in production today, against a
      `401 Unauthorized` from the inbound webhook as a control. That route is
      what records `EmailEvent` and, on a hard bounce or spam complaint, writes
      `EmailSuppression`. With it closed, a reader who marks a digest as spam
      suppresses nothing and keeps receiving them — which is the one failure
      mode a bulk sender cannot afford. See
      [`followups/postmark-event-webhook-closed.md`](../followups/postmark-event-webhook-closed.md).

- [ ] **Google / Apple sign-in**: update redirect URIs in both consoles to
      `https://api.nevarroapp.com/...` and set the `GOOGLE_*` / `APPLE_*` vars.
      Apple needs the public HTTPS return URL, which you now have.
- [ ] **Web push**: generate VAPID keys (one-liner is in `.env.example` line
      ~109) and set `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT`.
- [ ] **Sentry**: one Node project → `SENTRY_DSN`, set on **api and worker**
      (the worker reports separately and had no DSN wired at all until now).
      There is no browser project to create: `apps/web/src/lib/sentry.ts` is a
      deliberate no-op stub and `@sentry/react` is not a dependency.
- [ ] **Crawler cron** (grows search over time): Railway cron service,
      `python -m app.crawl.run`, root `services/search`, search env + the four
      `R2_*` vars.
- [ ] **GitHub Actions billing**: keep the spending limit healthy — a lapse
      makes every CI check fail red in ~3s (see
      `followups/deploy-and-payments-readiness.md` history), and with
      "Wait for CI" on, deploys stop too.

---

## Final launch verification (15 minutes, in order)

Steps 1 and 4 below, plus DNS, the served bundle's baked origin and the MX
records, are automated:

```bash
bash scripts/verify-live.sh          # or: DOMAIN=… bash scripts/verify-live.sh
```

It exits non-zero on any failure and prints the evidence for each check. Run it
after every deploy that touches the web service — it is the only thing that
catches a `VITE_*` change that was restarted instead of rebuilt. The rest of
this list is the manual half.

1. `curl https://api.nevarroapp.com/ready` → 200 (`/health` proves only that
   the process is up; `/ready` proves it can reach Postgres).
2. Fresh signup at `https://nevarroapp.com` → onboarding → inbox loads. Watch
   the browser console: a CORS error here means `WEB_ORIGIN` is stale on the
   api or the search service.
3. Newsletter arrives (Day 2 test) and opens with full body rendering.
4. Search: Discover tab returns catalog + live web results.
5. Password reset email arrives (if Day 3 outbound done).
6. Merge a trivial change to `main` → CI green → Railway auto-deploys → change
   visible live. **This round-trip is the proof the pipeline works.**
7. Unsubscribe flow on one real subscription completes.

## Notes

- `followups/deploy-and-payments-readiness.md` §2 discusses Stripe — that whole
  strand is moot: billing was removed for the beta. Its Railway section is still
  valid.
  Fixed 2026-08-02 along with webhook idempotency, the missing trial, and the
  annual price. Point Railway's healthcheck at **`/ready`** (not `/health`,
  which is liveness only and stays 200 with a dead database).
- The api runs from TS source via `tsx` in prod (workspace packages export `.ts`);
  known, tracked in `followups/deploy-pipeline-loose-ends.md`, not a blocker.
- Dev-only: the ingestion detector needs score ≥ 50 — synthetic test `.eml`s
  must include `List-Id` or `Precedence: bulk`, or they'll sit in
  `raw_inbound_emails` as "unclassified" and never become an issue.
