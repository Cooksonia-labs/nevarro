# Lying-comment sweep — the Node side

**Status: Partially complete 2026-08-29** — categories 2–4 swept across `apps/api/src`
and `services/email-worker`. One false claim found and corrected, two true
load-bearing claims pinned with tests. What was _not_ swept is listed at the
bottom so the next pass starts there rather than re-treading this one.

Companion to [`docs-are-intent-not-behaviour.md`](docs-are-intent-not-behaviour.md),
which is the rule; this is one application of it. #399 swept category 1
(`services/search/app/` and `crawl/`) and did not reach the Node side.

## What counts as a claim

Only **falsifiable** comments — ones asserting a _sequence_ or a _consequence_.
The tells: "so that", "which means", "this ensures", "falls back to", "retries",
"the next X will", "otherwise Y happens". A comment explaining _why_ a choice was
made is not in scope. A comment stating _what happens next_ is a testable claim,
and a claim nobody tests is a claim nobody has checked.

## The one that was wrong

**`apps/api/src/workers/index.ts:156`** — corrected.

> "This is a floating promise in a process with no `unhandledRejection` handler,
> and Node 20 defaults to `--unhandled-rejections=throw` — so any Redis hiccup
> here exits the worker."

Both clauses are false, and the evidence is **124 lines below the comment**:
`process.on('unhandledRejection', …)` at `workers/index.ts:280`, whose own
comment describes it as "a last-resort net… Log and keep running". The process
does not exit; it logs and continues.

Almost certainly true when written — the net was added later, and nothing
connects the two. That is the whole failure mode: a comment describing worse
behaviour than the code has, left to harden into a reason for the next decision.

**Fixed the comment, not the code.** The local `.catch()` should stay, for the
reason that outlives the stale premise: it is the only place that knows the
rejection belongs to _this_ enqueue. The global net receives a bare error with no
issue id and no queue name — and a contextless line at the process edge would not
have named the colon bug either, which is the incident the comment exists to
remember.

## The two that were true, and are now tests

Per the rule: where a load-bearing comment turns out to be true, pin it, because
that is the only thing that stops it drifting back into a lie.

### 1. Insights: Postgres before the search mirror

`services/insights/insights-service.ts:168` — "Postgres first: it's the source of
truth the feed reads, so a search-index outage can never lose a generation we
paid for." True: the `issueInsight.upsert` precedes `onEnriched`.

It was unpinned, and **the existing test did not cover it**. `does not block a
generation on a failing search-index mirror` asserts the row exists _afterwards_,
which stays true if you move the mirror first — the throw is caught and the
upsert then runs anyway.

The new test asserts **ordering, not presence**: it reads `issueInsight` from
inside the mirror callback, which can only succeed if the write already happened.
`undefined` there means the mirror never ran; `null` means it ran too early. Two
different failures, distinguished.

Red-teamed by moving the mirror above the upsert: **exactly one** test fails —
the new one. The other fourteen, including the failing-mirror test, stay green.
That is the proof the old test never covered this.

### 2. Inbound mail: the Worker treats a 413 as transient

`routes/webhooks/inbound-email.ts:34` explains why `MAX_INBOUND_MIME_BYTES` must
match Cloudflare's 25 MB ceiling exactly — "The Worker treats 413 as transient,
so the sender would retry the same oversized message until it bounced — a
permanent loss dressed up as a retry loop."

True: `PERMANENT_REJECT_STATUSES` is `{404, 410}`, so a 413 falls through to
`throw` → left for retry.

**It is a claim about a different service**, which is the worst kind to leave
unpinned: the worker's tests covered 500, 401, 400 and 404/410, but not the one
status the API sizes itself around. Adding 413 to that set would silently make
the API's comment false, and no build, type or test would notice.

Red-teamed by adding 413 to the set: the new test, and only it, goes red.

## Checked and found accurate — no change

Each verified by reading the path, not by reading the comment.

| Claim                                                                                     | Where                               | Verdict                                                                                                  |
| ----------------------------------------------------------------------------------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------- |
| "Scope by userId so a caller can only drop their own subscription (no IDOR)"              | `web-push-service.ts:144`           | True, and **already pinned** by `web-push-service.test.ts:126`                                           |
| "All other transport errors rethrow for BullMQ to retry"                                  | `workers/email-send-worker.ts:23`   | True — only `isInactiveRecipient` returns early                                                          |
| "Retries transient failures with exponential backoff… the worker swallows permanent ones" | `workers/queues.ts:129`             | True — `attempts: 3`, exponential, and the worker acks inactive recipients                               |
| "`lastSentAt` is left alone, so the next sweep retries them"                              | `workers/digest-worker.ts:139`      | True. Also safe against double-send: the re-enqueue reuses `digest-<user>-<dueAt>`, which BullMQ dedupes |
| "never throws: a storage hiccup must not stop the API booting"                            | `services/r2.ts:58`                 | True — every path returns, including the final attempt, which warns and returns                          |
| "Failures are logged and swallowed"                                                       | `routes/feedback.ts:40`             | True — catch logs, no rethrow, still 201                                                                 |
| "best-effort notification; never fail the run"                                            | `workers/feed-refresh-worker.ts:92` | True — per-notification try/catch inside the loop                                                        |
| "best-effort, non-blocking" bucket creation                                               | `server.ts:133`                     | True, and load-bearing on `ensureBucket` never throwing (verified above)                                 |

## What was NOT checked

Being explicit, because "I didn't check X" is more useful than a confident guess.

- **`apps/web`, `packages/*`, `apps/mobile`, `apps/extension`.** Nothing outside
  `apps/api/src` and `services/email-worker` was swept. The client is a
  reasonable next target — reader anchoring and the delight/motion gating both
  carry sequence claims.
- **Category 1 on the Node side.** #399 swept `services/search/app/` and
  `crawl/`; this pass did not re-check them.
- **Comments that assert a _rendered_ consequence** ("so the row collapses",
  "so focus returns to…"). They are falsifiable but need a DOM, so they belong
  with a browser pass rather than a read-through.
- **Prisma schema doc comments.** Several make behavioural claims about cascade
  and index behaviour; verifying those needs a database, not a grep.
- Anything asserting behaviour of a **deployed** system (Railway restart policy,
  Cloudflare retry semantics beyond the Worker's own code). Not checkable here.

## Method note

The grep that found the candidates, so the next pass can widen rather than
reinvent it:

```
grep -rnE "^\s*(//|\*).*(falls back|so a .* (can|cannot|never)|before .* so|\
idempoten|retr(y|ies|ied)|backoff|swallow|best-effort|never throws|which means|\
this ensures|the next .* will)" <dir> --include='*.ts'
```

Roughly 60 candidates across `apps/api/src`; the table above is the subset where
being wrong would cost something. Returns flattened fast — after the first dozen,
the remaining hits were "why" comments rather than "what happens next".
