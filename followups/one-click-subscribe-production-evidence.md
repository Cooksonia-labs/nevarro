# One-click subscribe: the first production evidence

**Status: Open 2026-09-06.** Ships two fixes — the api image now carries the
catalogue its own scripts read (§2), and a rung-down subscribe now records the
evidence for its own failure (§4). The rest of this file is measurement, and it
corrects two other follow-ups plus an earlier section of this one that are now
wrong in places.

**The headline: the signup ladder has finally been run against live publishers,
and it completed 0 of 10.** §4 has the distribution.

The prompt was "make one-click subscribe actually one click". Everything below
is production data, read through `railway ssh` on the `api` service — which
[`confirmation-loop.md`](confirmation-loop.md) records as blocked by the
permission classifier. **That blocker is stale; `railway ssh` works.** Three
questions that file lists as unanswerable are answered here.

## 1. Double opt-in confirmations do arrive, and we have two of them

`confirmation-loop.md` says the loop "has never run against a real publisher"
and names a single discarded message on 2026-08-31 that "was never inspected".

There are **15 discarded inbound messages** in production, and **two of them are
unmistakable double opt-in confirmations** delivered to the right
per-subscription alias:

| received         | to                                     | from                         | subject                                          | score  |
| ---------------- | -------------------------------------- | ---------------------------- | ------------------------------------------------ | ------ |
| 2026-09-03 02:13 | `u-…+bitsaboutmoney@in.nevarroapp.com` | `noreply@bitsaboutmoney.com` | 📫 Confirm your subscription to Bits about Money | **−5** |
| 2026-09-02 01:26 | `u-…+platformer@in.nevarroapp.com`     | `support@platformer.news`    | 🙌 Complete your sign up to Platformer!          | **15** |

Both `authVerdict: pass`, both carrying a `subscriptionId`, both below the 30
threshold and therefore `classification: discard`. Signals on the first:
`["html-ratio:+15","personal-reply-to:-20"]` — no `List-Unsubscribe`, no
`List-Id`, exactly the classifier collision that file predicts.

**This is the fixture it asks for.** Two real ones, from two different ESPs.

### But the timeline says these could not have been promoted

| what                                  | when           |
| ------------------------------------- | -------------- |
| confirmation loop lands (#445)        | 2026-08-31     |
| Platformer confirmation arrives       | 2026-09-02     |
| Bits about Money confirmation arrives | 2026-09-03     |
| **subscribe worker lands**            | **2026-09-04** |

The confirmations predate the worker that moves a row to
`AWAITING_CONFIRMATION`. So these two are evidence that **confirmations reach
us at the right address**, not evidence about whether the loop promotes them.
That second question is still open and now cheap to answer: subscribe to one
Substack publication and watch the same table.

## 2. The paid backfill could not run in production at all

`backfill-source-paid.ts`, `backfill-capability`'s upstream and `assign-rungs.ts`
all read `../../../services/search/data/*.json`. **The api image never copied
that directory**, so the documented command in
[`service-state-spine-2026-09-04.md`](service-state-spine-2026-09-04.md) dies on:

```
Error: ENOENT: no such file or directory,
open '/app/services/search/data/seed_newsletters.json'
```

That matters more than a broken script: the paid backfill is the only thing that
marks an **existing** source row as charging money, so while it cannot run, a
reader can tap Subscribe on one of the nine paid publications and the worker
runs the solver against a paywall — the exact thing the gate exists to prevent.

**Fixed here**: `COPY services/search/data services/search/data` in
`apps/api/Dockerfile`. Data only, ~10 JSON files; the search service builds from
its own context and is unaffected. The documented runbook works after the next
api deploy.

## 3. Corrections to `service-state-spine-2026-09-04.md`

That file says all 21 production source rows sit at `NEEDS_RECIPE` and that
nothing ever copied `signup_url` onto a source row. **Both are now false.** Every
one of the 12 subscriptions carrying an ingest alias has a source row with a
signup URL, and their service states are real:

- `SERVED_BY_FEED` × 8 — sidebar, theaviationhub, thepointsguy, gamefile,
  heated × 2, cryptobigstories, morningbrew
- `ASSISTED` × 4 — tldr, going, readthepeak, reallyamerican

So the capability derivation is working on live data. Whoever runs the paid
backfill next should re-measure rather than trusting that file's tallies.

## 4. The ladder has now been measured: **0 of 10**

Superseded. This section used to say the ladder was unexercised (1 job ever).
On **2026-09-05 23:36 UTC** `scripts/requeue-stalled-subscribes.ts --apply
--limit 10` re-enqueued the 10 stalled rows that carried an explicit prior tap.
All 10 ran to completion against live publishers; the queue drained to
**11 completed, 0 failed**.

**None succeeded.** Every one walked `REQUESTED → RESOLVING → SUBMITTING →
RUNG_DOWN` — so the ladder genuinely opened a browser and reached the form; it
did not refuse early.

| outcome              |   n | publishers                                       | whose failure is it? |
| -------------------- | --: | ------------------------------------------------ | -------------------- |
| `SILENTLY_SWALLOWED` |   4 | techinasia.com, heatmap.news, readthepeak.com ×2 | undetermined         |
| `BROWSER_ERROR`      |   3 | reallyamerican.com ×2, technode.com              | **ours**             |
| `PUBLISHER_REFUSED`  |   2 | tldr.tech ×2                                     | theirs               |
| `NO_FORM`            |   1 | going.com                                        | ours (locator)       |

**`AWAITING_CONFIRMATION`: 0. `NEEDS_HUMAN`: 0.** The predicted distribution was
"some solved, some CAPTCHA, the rest rung down"; the real one has nothing in the
first two buckets. Not one page was detected as challenging us, which is itself
worth suspecting — 10 live publishers with zero CAPTCHAs is more likely a
detector that never fires than an internet without CAPTCHAs.

### `SILENTLY_SWALLOWED` is not a false negative — checked

"Form still present, nothing said" is also what a _successful_ submit looks like
if the publisher re-renders the form. If those 4 had actually registered, a
double-opt-in confirmation would have arrived at the per-subscription alias, the
way the two in §1 did. **In the 10.5 hours after the run there were zero.** The
only inbound row was a Morning Brew edition delivered to a bare account address
on a pre-existing subscription. So the solver's own verdict was honest: those
submissions did not register.

### 5 of the 10 were undiagnosable, and that is now fixed

`subscribe-workers.ts` built its audit detail from `result.successSignal` alone.
`BROWSER_ERROR` carries its message on `SolveResult.error` and
`PUBLISHER_REFUSED` carries `SolveResult.status` — **both were dropped**, so the
5 rows that most needed evidence recorded a bare enum name. A 403 (blocked as a
bot) and a 503 (bad minute on their server) have opposite fixes and were
indistinguishable.

Fixed here, with `tests/subscribe-outcome-detail.test.ts` asserting on the
evidence rather than the state — the state reached `RUNG_DOWN` correctly all
along, which is why nothing caught this. Verified by reverting the fix: exactly
the two new assertions fail, the two control assertions still pass.

## 5. The re-run: identical outcomes, and now we know why

Run again **2026-09-07 01:30 UTC**, with the diagnostics fix live on the worker
(verified in the running container, not inferred from the merge). Same 10 rows,
now at `RUNG_DOWN` with `subscribeFailures` 1. Queue drained **10 completed,
0 failed**.

**The distribution reproduced exactly** — 0 of 10, same buckets, same
publishers. This ladder is deterministic against these hosts, not flaky, which
means the failures are properties of the publishers and the solver rather than
of a bad afternoon.

What the 5 previously-opaque rows actually were:

| publisher             | recorded before     | actually                                                 |
| --------------------- | ------------------- | -------------------------------------------------------- |
| reallyamerican.com ×2 | `BROWSER_ERROR`     | `page.goto: net::ERR_SSL_VERSION_OR_CIPHER_MISMATCH`     |
| technode.com          | `BROWSER_ERROR`     | `locator.click: Timeout 30000ms` on `form.nth(2)` submit |
| tldr.tech ×2          | `PUBLISHER_REFUSED` | **HTTP 429**                                             |

Three unrelated problems that one bare enum name had made look like one:

- **reallyamerican.com is not our bug.** Chromium cannot complete a TLS
  handshake with that host — it never reached a page, let alone a form. No
  solver change fixes this; it needs a decision about whether we relax TLS for
  such hosts (probably not) or mark them unautomatable.
- **technode.com is our bug, and a specific one.** The submit control resolved
  and then was never actionable for 30s — covered, disabled, or off-screen. The
  solver picked `form.nth(2)`, so the candidate ranking may also be choosing the
  wrong form. This is the one genuinely fixable failure in the set.
- **tldr.tech is self-inflicted.** 429 is rate limiting, and the batch contained
  **two** tldr.tech jobs that ran concurrently.
  [`locate-coverage-2026-09-04.md`](locate-coverage-2026-09-04.md) already
  records tldr throttling three of its own entries at concurrency 4 — the same
  trap, unrecognised the first time because the status was discarded. Counting
  it as a publisher refusal was wrong. **Per-host serialisation is the fix**, and
  until it lands any multi-subscriber publisher will look hostile.

`subscribeFailures` is now 2 of `MAX_SUBSCRIBE_FAILURES` 3 on all ten, so one
more unmodified run retires them from the policy. Do not spend that third
attempt on an unchanged solver.

### The re-run nearly measured nothing

BullMQ dedupes on job id, and it retains **completed** jobs — so `add()` with an
id that finished earlier returns the old job and queues nothing, silently. All
11 ids from the first run were still in the completed set. The script would have
printed `Enqueued 10` while enqueuing none, and the old outcomes would have been
read back as new ones. Caught by checking the queue before applying, not by the
script, which had no idea.

Fixed here: `jobDisposition()` in `requeue-policy.ts` (in `src/`, because
`scripts/` is outside `tsconfig.json` and neither typechecked nor testable)
replaces a finished job and refuses to touch an unfinished one, and the script
now reports what it actually queued rather than the size of its candidate list.

## What would actually finish "one click", in order

1. ~~Re-derive the stalled `ASSISTED` rows.~~ **Done** — see above. The bounded
   re-enqueue (`requeue-policy.ts` + its script) is the honest version of the
   sweeper `workers/index.ts` refuses: every row it admits has an explicit prior
   tap. Its allowlist matters — a denylist first drafted here selected 13
   `VERIFYING` rows and would have submitted to real publishers twice.
2. ~~Then measure.~~ **Done, and the answer is 0/10.**
3. ~~Re-run the 10 now that failures are diagnosable.~~ **Done** — §5. Identical
   0/10, and the three opaque buckets resolved into three unrelated causes.
4. **Serialise per host.** The cheapest real win and the only one with a known
   cause: two `tldr.tech` jobs in one batch earn a 429, and the same trap is
   already recorded in `locate-coverage-2026-09-04.md`. Until this lands, every
   publisher with two subscribers looks like it is refusing us.
5. **Fix the `technode.com` click.** The submit control resolves and is then
   unactionable for 30s, on `form.nth(2)` — worth checking whether form
   selection is also wrong before fixing the click itself.
6. **Then `SILENTLY_SWALLOWED` (4)** — the biggest bucket and the real product
   problem. Still a genuine open question whether those publishers need JS the
   solver isn't running or simply reject us quietly. Note this is now the only
   bucket whose cause is still unknown; everything else has a name.
7. **Leave `reallyamerican.com` alone** unless someone decides to weaken TLS for
   it. Chromium cannot handshake with that host; there is no solver fix.
8. **The confirmation loop is still unjudged.** It has two real inputs (§1) and
   zero real runs. Neither production run added anything — no submission got far
   enough to produce a confirmation. It cannot be tested until something reaches
   `AWAITING_CONFIRMATION`.

## What this says about the product claim

Unchanged for the reader: tapping Subscribe still creates the subscription and
the alias and never dumps them on a publisher page with nothing. But the honest
current state of the automated leg is that **against these 10 live publishers it
completed none of them.** The handoff is doing the work, not the solver. Any
copy that implies otherwise is ahead of the evidence.

## What cannot be automated, and should not be

Unchanged and deliberate: a CAPTCHA or an unknown required field ends at
`NEEDS_HUMAN`, and a paid publication is refused before a browser opens because
only the reader can authorise a payment. "One click" is a promise about the
_reader's_ effort — the subscription and alias exist after one tap, and any
handoff carries the address — not a claim that every publisher can be automated.
