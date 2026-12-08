# Inbound mail sweeper

**Status: Completed 2026-08-09** — built as `apps/api/src/services/email/inbound-sweeper.ts`,
armed on a 5-minute timer from the worker process. Carved out of the 2026-08-02
backend-readiness pass (PR #318), which shipped the other two items in its scope
(password-reset honesty, `/ready`).

Two things the build turned up that this file did not anticipate:

- **A plain re-enqueue would have been a silent no-op.** The producer sets a stable
  `jobId`, the queue retains failed jobs (`removeOnFail: 5000`), and BullMQ treats an
  existing job hash in _any_ state — including `failed` — as a duplicate and returns
  without adding. So the sweeper removes the retained job first. This also means the
  "provider redelivery rescues it" path described below only works while the job has
  not yet exhausted its attempts.
- **`authVerdict` is nullable**, so the obvious `{ not: 'fail' }` filter compiles to
  `auth_verdict <> 'fail'` and silently excludes NULL rows — which are the ones stored
  before the spoof guard shipped, i.e. the oldest stranded mail. The filter is an
  explicit `OR` against null.

## The gap

`services/email/inbound-intake.ts:82-93` swallows enqueue failures and leaves the
row at `processedAt = null`. `routes/webhooks/postmark-inbound.ts:14-15` says such
rows "can be swept later". **No sweeper exists anywhere in `src/` or `scripts/`.**

Store-then-enqueue-then-200 is the right shape — it means a provider never
redelivers a message we already hold. But it only works if something eventually
picks up what failed to enqueue. Today, if the worker is down or Redis blips
during the enqueue hop, the mail is durably stored and **permanently invisible**:
the user never sees the edition, nothing errors, and recovery needs manual SQL.

Made more likely, not less, by the fact that inbound is the product's core path.

## What to build

A periodic worker job that:

1. selects `rawInboundEmail` where `processedAt IS NULL` and
   `receivedAt < now() - 5 minutes` (the delay avoids racing a healthy enqueue);
2. re-enqueues each onto the ingestion queue, reusing the existing job-id
   idempotency so a double-enqueue is harmless;
3. logs a count, so "N messages were stranded" is visible rather than silent;
4. caps the batch so a large backlog doesn't stall the worker loop.

Sits naturally alongside the other scheduled jobs in `apps/api/src/workers/`.

## Verification

Drop an `.eml` with the worker stopped, confirm the row lands with
`processedAt = null`, start the worker, and confirm the edition appears without
manual intervention.
