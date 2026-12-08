# Cloudflare Email Workers inbound

**Status: Open** — but only for the last mile. Both halves are deployed and the path is
**proven working end to end in production** (2026-08-30T21:33Z, real message, worker →
API → 200). What remains is proving an _edition_ reaches a _reader_, which is a
subscription/fan-out question, not a delivery one.

## Corrections, 2026-08-30 (this file was materially wrong)

Everything below the "Not done" heading claimed the Worker was undeployed and no secret
was set anywhere. All three claims were false by 2026-08-20, and believing them cost real
debugging time. Verified against the live systems:

- **The Worker is deployed.** `nevarro-email-worker`, live version
  `<worker-version-id>`, uploaded 2026-08-20T17:36Z. `/health` answers
  `{"status":"ok","apiBase":"https://api.nevarroapp.com","tokenConfigured":true}`.
- **`INBOUND_TOKEN` is set** on the Worker, and **`CLOUDFLARE_INBOUND_SECRET` is set** on
  Railway `api` and `worker` (43 chars).
- **They match, and mail has flowed.** Production logged
  `POST /api/email/inbound?provider=cloudflare → 200` at 2026-08-30T16:15:37Z. Since
  `authenticate` runs first and a 200 is only returned after
  `prisma.rawInboundEmail.create`, that single line proves the tokens match _and_ that a
  `raw_inbound_emails` row exists. Cloudflare's Email Routing analytics show 13 messages
  matching the catch-all between 08-20 and 08-30.
- **Email Routing was disabled at the _zone_ level** at 2026-08-30T16:47Z, 32 minutes
  after that successful delivery. An earlier revision of this file claimed that also
  stopped `in.nevarroapp.com` and was the outage. **That was wrong — disproven by test,
  same day.** With the zone still showing `enabled:false, status:unconfigured`, a real
  message to `u-test1234@in.nevarroapp.com` was delivered end to end at 21:33:42Z:

  ```
  worker  {"msg":"inbound relayed","token":"test1234","senderDomain":"example.net",
           "bytes":4757,"status":200}
  api     POST /api/email/inbound?provider=cloudflare  ->  200  (97ms)
  ```

  **A subdomain registered for Email Routing keeps routing while the zone toggle is off.**
  The zone flag governs the apex; the subdomain has its own MX and its own
  `enabled:true, status:ready`. So a subdomain-only setup — apex on another provider,
  `in.` on Cloudflare — is a supported steady state, not a broken one.

- **Do not "fix" this by enabling Email Routing on the zone.** Cloudflare refuses while a
  non-Cloudflare MX is on the apex (`Non-Cloudflare MX records exist [code: 2008]`), and
  satisfying it would mean removing Google's apex MX — which is what makes
  `admin@nevarroapp.com` work. Enabling would also plant
  `v=spf1 include:_spf.mx.cloudflare.net ~all` on the apex; **two `v=spf1` records is a
  hard permanent SPF failure**, worse than none. The apex must keep exactly one MX
  (`1 smtp.google.com`) and exactly one SPF
  (`v=spf1 include:_spf.google.com include:spf.mtasv.net ~all`). There is nothing to
  restore and nothing to enable.

**The lesson worth keeping: absence of evidence was not evidence of absence.** There was
no read surface for `raw_inbound_emails` and Railway keeps ~1h of logs, so "no rows ever"
was an assumption nobody could check. `GET /admin/inbound` now exists for that.

## Still open

- Prove an edition reaches a reader. Delivery itself is no longer in question — a message
  reaches the API and is stored. Under `INGEST_MODE=master` a
  stored issue only reaches someone if the sender is registered via `POST /admin/senders`
  _and_ a reader holds an ACTIVE subscription; otherwise `fanOutNewEdition` notifies zero
  users and the issue exists but is invisible. That is the likeliest reason inbound has
  read as "nothing arrives" even during windows when it worked.
- The Worker's CI job is still not a required check.
- No automated end-to-end test across the two halves.

## Two things noticed while fixing this, deliberately not changed

- **The Worker permanently rejects on 404/410, and the API never returns either.** The
  set is right for what it was designed against, but it means that branch can only fire on
  an _infrastructure_ 404 — a wrong `NEVARRO_API_BASE`, an unmounted route, an edge 404 —
  in which case every inbound message is permanently bounced while the Worker logs the
  benign-sounding `inbound rejected by API`. Worth revisiting; not touched here.
- **Unauthenticated rejections (401, unknown provider) deliberately get no durable row.**
  Anyone can POST that URL, so a row per request is an anonymous unbounded write against a
  shared Postgres. They get a structured log line and a counter on `GET /admin/inbound`
  instead; the boot-time `INBOUND_PROVIDERS` check is what makes a closed provider loud.

## What this is

A fourth provider on `POST /api/email/inbound`, so inbound mail can arrive through
Cloudflare Email Routing instead of Postmark/Mailgun/SES. Mail hits a Cloudflare Email
Worker, which relays the raw RFC 5322 bytes here; account resolution, spoof handling and
storage are unchanged.

```
incoming email → Email Routing → email() Worker → POST /api/email/inbound?provider=cloudflare
              → handleInboundDelivery → account → stored
```

## Done (this PR)

- `cloudflareAdapter` in `services/email/inbound-adapters.ts` — shared-secret **header**
  auth (`x-nevarro-inbound-token`), raw MIME through the existing `emlToPostmarkPayload`,
  SPF/DKIM/DMARC read from the `Authentication-Results` line Cloudflare stamps on the
  message. Closed when `CLOUDFLARE_INBOUND_SECRET` is unset.
- `InboundAdapter.normalize` now takes the whole `InboundRequest`, not just the body. A
  raw-MIME provider has nowhere in the body to put the SMTP envelope, so Cloudflare sends
  it in `x-nevarro-envelope-to` / `-from`. The three existing adapters destructure
  `{ body }` and are otherwise untouched.
- A `message/rfc822` parser scoped to the inbound plugin, with its `bodyLimit` on the
  parser rather than the route so the three JSON providers keep the 1 MB default.
- `CLOUDFLARE_INBOUND_SECRET` in config + `.env.example`.
- 6 new tests; the pre-existing Postmark/Mailgun/SES cases act as the regression guard
  that the raw-body parser did not leak into their paths.
- **The full path has been driven once, locally, after #366 merged.** A real Email Worker
  under `wrangler dev` → the API on a local port → the dev Postgres. The stored row:

  ```
  provider           | cloudflare
  delivered_to       | u-deadbeef+stratechery@in.nevarroapp.com
  auth_verdict       | pass
  subject            | Cross-repo integration edition
  ```

  The `+stratechery` tag survived the whole trip, and `auth_verdict` was parsed out of the
  `Authentication-Results` line rather than trusted from a side channel. The negative case
  was forced too: a wrong `INBOUND_TOKEN` on the Worker produced a 401 here, the Worker
  threw (SMTP temp failure, so the sender retries), and the row count did not move.

- **The Worker now lives in this repo** at `services/email-worker` (moved 2026-08-16). It sits
  outside the pnpm workspace, like `services/search`, because it deploys to Cloudflare rather
  than Railway and carries its own dependency tree — keeping wrangler and workerd off the
  workspace lockfile and out of every `pnpm -r` and Docker build. Its own CI job
  (`Email worker tests (Cloudflare)`) runs `npm ci`, typecheck, the 28 tests, and a real
  `wrangler deploy --dry-run`.

## Not done

- **The worker's CI job is not yet a _required_ check.** It runs on every PR but branch
  protection still lists only the original eight, so a red worker job cannot block a merge
  until it is added:
  `gh api -X PUT repos/Cooksonia-labs/nevarro/branches/main/protection --input <body>`
- ~~**Email Routing is not configured.**~~ **Done.** `in.nevarroapp.com` MX points at
  `route1/2/3.mx.cloudflare.net` and a zone catch-all delivers to the Worker
  (`enabled, action: worker:nevarro-email-worker`). See the corrections at the top: the
  zone-level toggle being off does **not** stop the subdomain.
- ~~**No secret is set anywhere.**~~ **Done 2026-08-20.** Both sides set and proven
  matching over the wire.
- **No automated end-to-end test across the two halves.** The run above was by hand. CI
  covers each side separately; nothing boots the API and the worker together.

## Worth knowing before touching this

- **Do not add a recipient filter to the Worker.** Under `INGEST_MODE=master` — the
  shipped default — mail lands on one shared address and routes by _sender_, so there is
  no `u-XXXXXXXX` token in the recipient to match on. A Worker that gated on the address
  shape would drop everything. Same reason a domain allowlist is wrong: legacy accounts
  still hold `@in.flimsi.app`.
- **The 25 MiB limit on both sides is deliberate.** It matches Cloudflare's own inbound
  ceiling. A smaller limit here would 413 a message Cloudflare already accepted, and the
  Worker treats 413 as transient — so the sender would retry the same oversized message
  until it bounced.
- **The Worker only permanently rejects on 404/410.** Everything else, including 401 and
  400, throws so the sending MTA retries. A bad secret is our bug; bouncing a newsletter
  over our bug loses an edition.
