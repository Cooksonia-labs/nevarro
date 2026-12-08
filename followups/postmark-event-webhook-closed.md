# Postmark's outbound event webhook is closed in production

**Status: Completed 2026-10-09 — both halves armed and verified; first real
events land with the next digest.** `POSTMARK_WEBHOOK_SECRET` is set on `api`
and `worker` (identical — compared by sha256, not by eye), and Postmark webhook
`25974162` now posts Delivery/Bounce/SpamComplaint/SubscriptionChange to the
route with the matching token. Evidence in "How it was closed" at the foot of
this file. Originally found 2026-10-09 while verifying that the daily-digest
copy change actually reaches readers. Not caused by that change; it predated it.

_Everything from here to "How it was closed" is the original diagnosis, kept as
the audit trail. It describes production **as filed** — all of it is now fixed._

`POST /webhooks/postmark/events` returned **503** in production:

```
$ curl -X POST https://api.nevarroapp.com/webhooks/postmark/events -d '{}'
503  {"error":"Outbound event webhook not configured"}

$ curl -X POST https://api.nevarroapp.com/webhooks/postmark/inbound -d '{}'   # control
401  {"error":"Unauthorized"}
```

The control matters: the inbound webhook answers 401, so the route exists, the
deploy is current, and the difference is configuration rather than a missing
endpoint. `POSTMARK_WEBHOOK_SECRET` was absent from the `api` and `worker`
services; `routes/webhooks/postmark-events.ts` checks it first and 503s before
anything else.

## Why it matters more now

That route is the only writer of `EmailEvent`, and on a hard bounce, spam
complaint or unsubscribe it calls `suppress(...)` to add the recipient to
`EmailSuppression`. With it closed:

- **a reader who marks a digest as spam suppresses nothing**, and keeps
  receiving digests — the complaint repeats, and complaint rate is the metric
  mailbox providers actually act on;
- **hard bounces never land on our list**. The one path still working is
  `email-send-worker.ts`'s inline 406 `INACTIVE_RECIPIENT` handler, but that
  fires on _Postmark's_ own suppression list refusing a send — it is the
  provider protecting itself, after the reputation damage, not us avoiding it;
- there is no outbound delivery telemetry at all, so "did the digest arrive"
  has no answer in our own data.

The daily digest is bulk mail going out on a 5-minute sweep to every enabled
reader, and `UserDigestPreference.enabled` **defaults to `true`**. That is the
shape where an unheard complaint compounds.

## What is actually fine

Sending works. `POSTMARK_SERVER_TOKEN`, `EMAIL_UNSUBSCRIBE_SECRET` and
`EMAIL_FROM_ADDRESS` are all set on both services, the sweep passes its Postmark
gate, and a real digest was delivered 2026-10-09 12:00 UTC (`email sent`).
RFC 8058 one-click unsubscribe headers ride on every digest, so the _polite_
exit works — this is about the reader who uses the spam button instead.

## To close (as filed — superseded by "How it was closed")

The last paragraph of this section turned out to be **wrong on one point**: the
Postmark _dashboard_ is not required, because the Webhooks API accepts the custom
header. Production env writes were indeed denied on the first attempt. Kept
as-filed so the correction is visible.

Not doable from a session: it needs a secret generated, set as
`POSTMARK_WEBHOOK_SECRET` on **both** `api` and `worker`, and the matching
webhook configured in the Postmark dashboard to send the token in the
`POSTMARK_WEBHOOK_TOKEN_HEADER` header. Production env writes are denied here
and the dashboard is not reachable from a session.

Verify afterwards with the same two curls: the events route should answer **401**
like its inbound sibling, not 503. Then send one mail to a Postmark test bounce
address and check an `EmailEvent` row and an `EmailSuppression` row appear.

Related: [`digest-says-what-arrived.md`](digest-says-what-arrived.md) (what sent
the digest looking at this), `docs/GO-LIVE.md` Day 3.

---

## Addendum 2026-10-09 (second session, independent confirmation)

Confirmed the above from the **provider** side, and found that setting the secret
is only half of it.

**Ground truth from Postmark, not from our mirror of it** (read with
`POSTMARK_SERVER_TOKEN`, which works — HTTP 200):

| query                                      | result                                       |
| ------------------------------------------ | -------------------------------------------- |
| `/stats/outbound?fromdate=2025-01-01`      | `Sent: 63`, `Bounced: 0`, `SMTPApiErrors: 0` |
| `/deliverystats`                           | `InactiveMails: 0`, all bounce types `0`     |
| `/messages/outbound/{id}/details` × all 63 | **63/63 carry a `Delivered` event**          |

Per-message, not from the summary endpoint: `Status: "Sent"` in the list view
only means Postmark accepted the message. The `Delivered` event is the one that
names the receiving server — e.g. `mx.<recipient-isp>. (<ip>)` and
`gmail-smtp-in.l.google.com. (192.179.16.26)`. So **outbound mail is genuinely
arriving**; the exposure here is the unheard-complaint/bounce path described
above, not a delivery failure.

**The secret alone will not close this.** Postmark has **zero** webhooks
registered — `GET /webhooks` returns `Webhooks: []`, and the legacy server-level
hooks are all empty (`DeliveryHookUrl`, `BounceHookUrl`, `OpenHookUrl`,
`ClickHookUrl`, and `InboundHookUrl`, on server `My First Server` / id
`20664142`). Setting `POSTMARK_WEBHOOK_SECRET` moves the route from 503 to 401,
but nothing would ever call it, and `EmailEvent` would stay empty — looking
exactly like a mail outage.

**The dashboard is not required.** The Webhooks API is reachable from a session
and supports the custom header the route expects, so step 2 is one call:

```bash
# after POSTMARK_WEBHOOK_SECRET is set on api + worker, with $SEC = that value
curl -X POST https://api.postmarkapp.com/webhooks \
  -H "X-Postmark-Server-Token: $POSTMARK_SERVER_TOKEN" \
  -H "Content-Type: application/json" -H "Accept: application/json" \
  -d '{
    "Url": "https://api.nevarroapp.com/webhooks/postmark/events",
    "MessageStream": "outbound",
    "HttpHeaders": [{ "Name": "x-postmark-webhook-token", "Value": "'"$SEC"'" }],
    "Triggers": {
      "Delivery":       { "Enabled": true },
      "Bounce":         { "Enabled": true, "IncludeContent": false },
      "SpamComplaint":  { "Enabled": true, "IncludeContent": false },
      "SubscriptionChange": { "Enabled": true }
    }
  }'
```

`Open`/`Click` are left off deliberately — nothing reads them and they are the
two that carry per-reader tracking.

**Do not fabricate an event to test it.** POSTing a synthetic `Delivery` payload
to the route writes a fake row into the one table that is supposed to be the
evidence. To prove the gate opened without writing anything, send the correct
token with a deliberately invalid body and expect a **400** (auth passed, payload
rejected); the first real rows then arrive with the next 04:00/08:00 digest.

**Meanwhile the number can no longer mislead.** `GET /admin/mail-delivery` now
returns `eventWebhookConfigured` and `eventsAreMeasured`, both `false` in
production today, so a `DELIVERY: 0` reads as "nothing was recording" instead of
"nothing arrived". Covered by
`apps/api/tests/mail-delivery-evidence.test.ts` ("a zero with no webhook
configured is NOT evidence that mail failed"), which fails if the flag is
hardcoded true.

---

## How it was closed (2026-10-09)

Both halves, in this order — the webhook must not be created first, or Postmark
starts posting to a route that still 503s and retries against a dead endpoint.

**1. Secret.** Generated 48 chars, appended to `.deploy-secrets.env` (mode 600,
gitignored at `.gitignore:29`), set on **both** `api` and `worker`. Verified the
three copies are the same value by comparing `sha256[:12]` rather than reading
them: `f082aa412ca0` on api, worker and local. A mismatch here authenticates on
one service and silently fails on the other, and eyeballing two 48-char strings
will not catch it.

**2. Webhook.** Created via the Webhooks API — **the dashboard was not needed**,
which the earlier "To close" section had assumed. ID `25974162`, stream
`outbound`, triggers `Delivery`, `Bounce`, `SpamComplaint`,
`SubscriptionChange`. `Open`/`Click` deliberately left **off**: nothing reads
them and they are the two that carry per-reader tracking.

### Verified, not assumed

| check                                      | before             | after                                    |
| ------------------------------------------ | ------------------ | ---------------------------------------- |
| `POST /webhooks/postmark/events`, no token | 503 not configured | **401**                                  |
| same, **correct** token + invalid body     | —                  | **400** `Invalid Postmark event payload` |
| same, **wrong** token + invalid body       | —                  | **401** (control)                        |
| `GET /webhooks`                            | `[]`               | **1** hook, url + triggers as above      |
| stored header token vs api/worker secret   | —                  | **sha256 matches**                       |

The 400/401 pair is the load-bearing one: the 400 proves the gate **opened** for
the real token (auth passed, payload rejected), and the wrong-token 401 proves
that 400 came from authentication succeeding rather than from the body alone.
Both were done with a deliberately invalid payload so **no row was written** —
POSTing a synthetic `Delivery` event would have put a fabricated record into the
one table that is supposed to be the evidence.

Services healthy after the variable-triggered redeploy: api `/ready` 200
`database: ok`; a fresh worker container passed the `/ready` gate
(`503 until armed` → `worker ready`) with all 10 queues armed, including
`email.send` and the `*/5 * * * *` `digest.send` sweep.

### What is still unproven, and why no test mail was sent

The provider's **first actual POST** has not been observed. It cannot be
triggered on demand — and more to the point, confirming it requires reading
`EmailEvent`, which needs either DB access (no public proxy; `railway ssh` is
denied in-session) or an admin session. Sending a mail to Postmark's bounce
tester would therefore have produced an action with **no observable result**,
which is worse than stating the gap. The first real rows arrive with the
04:00/08:00 digest.

**To confirm tomorrow:** `GET /admin/mail-delivery` as an admin should show
`eventsAreMeasured: true` (it reads the same `POSTMARK_WEBHOOK_SECRET` predicate,
so this flips on its own now) and a non-zero `events.DELIVERY` with a
`lastDelivery.messageId`. Cross-check against Postmark
`/messages/outbound/{id}/details`: our `DELIVERY` count should match the number
of messages carrying a `Delivered` event. A `DELIVERY` of 0 **with**
`eventsAreMeasured: true` is now a real finding rather than an artefact.
