# Double opt-in confirmations are completed automatically

**Status: Open** — the loop is built and covered by unit + integration tests.
**It has never run against a real publisher**, and the production chain described
below is still unproven.

## What was wrong

Subscribing inside Nevarro stalled at `VERIFICATION_REQUIRED`. We told the reader
"finish this at the publisher" and nothing ever noticed when the publisher's
confirmation email arrived — even though, since inbound started working, it
arrives at the reader's own alias, inside our own pipeline.

**The mechanism was a classifier collision, not a missing feature.** A double
opt-in confirmation carries no `List-Unsubscribe` and no `List-Id` and is a short
message built around one link. `newsletter-detector.js` scores exactly those
signals, so a confirmation lands **below 30** and is classified `discard`. In
`processAliasedDelivery` that hit an early return which marked the row processed
and stopped. The confirmation reached us and we dropped it on the floor.

The single discarded production message on 2026-08-31 is the likely first
instance. It was never inspected — see "Still open".

## What was built

- **`services/subscriptions/confirmation-detector.ts`** — pure, no I/O. Returns
  a named refusal or a chosen link.
- **`services/subscriptions/confirm-signup.ts`** — follows the link, then
  promotes via the manager.
- **`subscription-manager.confirmPendingSignup`** — guarded state write, sibling
  of `handleVerificationRequired`. Routed through `canTransition` so an
  unsubscribed or cancelled row can't be dragged back to `ACTIVE`.
- Wired at the exact early-return in `workers/email-ingestion-worker.js` where
  confirmations previously died. **Best-effort**: a slow or failing publisher link
  can never fail ingestion.

### Five gates, all of which must pass

1. `not_pending` — the subscription must be at `VERIFICATION_REQUIRED`.
2. `suspect_auth` — `authVerdict: 'suspect'` may attribute a delivery, never grant one.
3. `stale` — within 72h of `provisionUpdatedAt`.
4. `too_many_links` — a link-dense message is an edition, not a confirmation.
5. `host_mismatch` — **the load-bearing one.** The link's registrable domain must
   match the publication, or the platform's confirmation host
   (`substack.com`, `ghost.io`, `beehiiv.com`, `buttondown.email`).

Gate 5 is what makes this not a phishing vector. An alias is not a secret — every
publisher a reader signs up with learns it — so "arrived at the alias" is not
evidence of anything. Without the host check, anyone who learns an alias could
send a plausible confirmation during the pending window and have the server fetch
a URL of their choosing.

**CAPTCHA is a result, not an error.** If the fetched page looks like a bot check
we stop and report it. Nothing tries to solve one.

Outbound fetch uses `utils/net-guard.js` `fetchPublicUrl`, not
`url-guard.isPublicHttpsUrl`: real ESP confirmation links are frequently `http:`
or redirect through it, and `net-guard` re-validates the SSRF guard on every
redirect hop and blocks `localhost` / `*.local` / `*.internal`.

## How much of the catalog this can serve

**~22 of 245 (≈9%)** as the system is wired today, and the ceiling is **26.1%**.

Of the ~90 publications sitting at `VERIFICATION_REQUIRED`, only ~22 are
handler-eligible; the rest have no signup handler, so no confirmation will ever
arrive to close a loop on. 181/245 (73.9%) have no handler at all: 155 `custom`
(no shared endpoint by definition), 15 beehiiv (CAPTCHA), 4 publisher-authenticated
APIs, 7 other.

Raising ~9% toward 26.1% is a separate pass — a working feed currently suppresses
publisher signup entirely (`recordOnly = deliverableIssues > 0`).

## Still open

1. **Never run against a real publisher.** Every test uses a stubbed `fetch`. The
   Substack and Ghost handlers' real-world success rate remains unmeasured, which
   is exactly the pattern [`a-double-must-be-able-to-fail.md`](a-double-must-be-able-to-fail.md)
   warns about.
2. **The production chain was not demonstrated.** Signup → confirmation row in
   `raw_inbound_emails` → link followed → `ACTIVE`/`PUBLISHER` → edition rendering.
   Blocked on production DB access: `railway run` injects
   `postgres.railway.internal`, unroutable from a laptop; no public/proxy URL is
   exposed on either the `api` or `Postgres` service; `railway ssh` was denied by
   the permission classifier. `railway logs` does work.
   **Resume:** read the 2026-08-31 `discard` row via `GET /admin/inbound?outcome=discard`
   and check `detectionScore` + `detectionSignals`. A sub-30 score with neither
   `List-Unsubscribe` nor `List-Id` confirms the premise and yields a real fixture.
3. **No user-facing notification yet.** The reader is not told the signup
   completed. `POSTMARK_SERVER_TOKEN` is unset in production, so an email would be
   a silent no-op — it has to be in-app or web push.
4. **`PUBLISHER` stickiness is now live**, not latent — see
   [`publisher-delivery-has-no-unstick-signal.md`](publisher-delivery-has-no-unstick-signal.md).
   Deliberately not fixed here.

## Note on the test harness

Six integration cases pass, but only **one** of them fails when the wiring is
removed. The other five assert the _absence_ of an action (no fetch, Bob
untouched, no edition created) and so pass trivially without the feature. They
are guards against over-firing, not evidence the loop works. Read them that way.
