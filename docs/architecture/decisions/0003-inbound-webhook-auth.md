# ADR 0003 — Authenticate Postmark inbound webhook with a custom token header

- **Status:** Accepted
- **Date:** 2026-05-17

## Context

Postmark's inbound parsing webhook will POST a JSON payload to
`/webhooks/postmark/inbound` on every email delivered to one of our users'
forwarding addresses. We need a cheap, reliable way to confirm that the
caller is actually Postmark — not a random internet host trying to inject
fake newsletters into our database.

Postmark itself offers two practical authentication mechanisms:

1. **HTTP Basic Auth in the webhook URL** — Postmark adds an `Authorization:
Basic <base64>` header to every request. The credentials live in the
   webhook URL configured in Postmark's dashboard.
2. **Custom headers** — Postmark lets you attach arbitrary static headers to
   the webhook request. The standard pattern is
   `X-Postmark-Webhook-Token: <shared-secret>`.

(There's also IP allowlisting against Postmark's published IP ranges, but
that's a network-layer control and doesn't fit the per-request shape we
need here. It's also brittle — Postmark's IPs change.)

## Decision

Use a **custom `X-Postmark-Webhook-Token` header**, validated against
`config.POSTMARK_INBOUND_SECRET` via a timing-safe comparison
(`crypto.timingSafeEqual` over SHA-256 digests so length differences don't
leak).

## Why not Basic Auth in the URL

- **Secret in URL.** Basic Auth puts `Authorization: Basic …` in the request
  headers, but the secret originates from the webhook URL configured in
  Postmark. The URL ends up in Postmark's UI, Postmark's audit log, our
  Postmark configuration tooling, screenshots, and — if anyone ever logs
  the inbound webhook URL anywhere on our side — our logs. A custom header
  rotates cleanly without changing the URL we register with Postmark.
- **Rotation cost.** Rotating Basic Auth means updating the URL in Postmark,
  which means a brief window during which both the old and new URLs need to
  be accepted. A header-based secret can be rotated by issuing a new value
  and accepting both old and new for a short overlap, with no DNS or URL
  churn.
- **Multi-tenant friendly.** If we ever add a second Postmark server (e.g.
  staging vs prod), per-environment headers keep environments cleanly
  separated. URL-based credentials force the URL itself to encode that
  separation.

## Why not IP allowlist (alone)

- Postmark's IP ranges change without notice, so an allowlist needs to be
  kept in sync with their published list.
- An allowlist alone doesn't help us in test, in CI, or against a
  hypothetical attacker who can spoof source IPs in network paths we don't
  fully control. It's defense-in-depth, not authentication.

If we run inbound traffic through a CDN/edge later, we'll add IP allowlist
or mTLS at the edge in addition to the header check.

## Consequences

- **Timing-safe compare.** We compare `crypto.timingSafeEqual` over
  `sha256(provided)` vs `sha256(expected)`. The hash makes the comparand
  fixed-length regardless of input, so the comparison doesn't leak length
  via timing.
- **No request body inspection on the auth check.** The header is verified
  before we look at the body, so malformed payloads from unauthenticated
  callers don't reach `zod.safeParse` or Prisma.
- **Logging.** We do not log the header value, and pino's existing
  `req.headers.authorization` and `req.headers.cookie` redaction continues
  to apply. The webhook token is sent in a different header, so we add
  `req.headers["x-postmark-webhook-token"]` to the redaction list if we
  ever start serializing request headers in our logs (we don't, today).
- **Rotation playbook.** Update `POSTMARK_INBOUND_SECRET`, deploy, then
  update the header value in Postmark's webhook configuration. Optionally
  accept both old and new values for a short overlap if zero downtime is
  required — that's a code change to support, not in scope for Phase 1.

## Triggers to revisit

- We start receiving webhooks from anyone other than Postmark for the same
  route (move to per-tenant secrets).
- We adopt an edge layer (Cloudflare, AWS API Gateway) that can do mTLS or
  signature verification — pull the auth check up to the edge.
- Postmark adds HMAC-signed webhook bodies, which is strictly stronger
  than a shared secret. Switch to that if/when it lands.
