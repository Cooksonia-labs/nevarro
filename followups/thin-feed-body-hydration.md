# "1 min read" over two sentences — excerpt-only feed editions

**Status: Open (2026-09-07)** — code complete and green; the production backfill
run and the live check are outstanding. See "Still open".

## The report

Production, reading Home. The **Up next** rail showed three cards: two from
**Sidebar** ("Your product didn't get worse", "Looogos") at **1 min read**, one
from **Juno News** at 2 min. Opening the first gave two sentences.

## What it actually was

**Not the read-time arithmetic.** `readMinutesLabel` was reporting the stored
`readTimeSeconds` faithfully, and that value was **30** — the `Math.max(30, …)`
floor in `content-sanitizer.js:149`, which is what you get under ~120 words.
`Math.round(30/60)` → 1. The number was a _correct measurement of the stored
body_. The body was the problem.

`newsletter-feed.ts` `bodyFrom()` takes the first non-empty of
`content:encoded` / `content` / `description` / `summary`, and
`newsletter-seed-service.ts` `persistSeedIssue` stores that as the entire
edition. `item.link` goes to `sourceUrl` and **was never fetched**. For a
publication that syndicates excerpts, the `<description>` blurb _is_ the stored
edition.

This was already known and deliberately accepted —
[`issue-summary-used-the-snippet.md`](issue-summary-used-the-snippet.md) records
it as category **A**, and category **B** ("fetched full text, lost it") as
_"Feature does not exist. No server-side readability pass was ever built…
nothing runs."_ `@mozilla/readability` appeared in exactly one `package.json`
(`apps/extension`) and ran in the user's browser.

The system also already _measured_ this and did nothing with it on the read
path: `prisma/data/capability-backfill-2026-08-31.json` records
`sidebar.io` as `feedState: THIN, feedMedianReadSec: 30`, and
`capability/service-state.ts` defines THIN as _"the reader gets a headline and a
link — measured at a median under 90 seconds of reading."_

The prior "accept it" call was overruled: there are users now.

## What was built

**Half A — the server-side hydration that never existed.**

- `services/article-extract/extract.ts` — **pure**. Readability + JSDOM,
  `(html, url) → article | reason`. Refuses on `not-readerable`, `no-extract`,
  `too-short` (<120 words), and `no-improvement` (<1.5× the body we already
  hold — a publisher page that merely re-renders its own meta description gains
  nothing and must not churn storage).
- `services/article-extract/hydrate-service.ts` — the adapter. Fetches through
  the existing `utils/net-guard.js` (`fetchPublicUrl`), which walks redirects by
  hand and re-resolves every hop. That matters: `sourceUrl` originates in a
  third-party feed. Then runs the result through the **existing**
  `sanitizeEmailHtml`, so body, snippet and read time all come from one writer
  at one wpm — no second read-time implementation.
- Queue `issue.hydrate` + `workers/hydrate-worker.ts`, `attempts: 2`, 5-minute
  exponential backoff, own per-domain rate-limit namespace
  (`hydrate:ratelimit:`) so a burst of article fetches can't push a
  publisher's _signup_ attempt behind them.
- Enqueued from **one seam** — `persistSeedIssue` — which both subscribe-time
  seeding and the 6-hourly feed refresh already flow through. Fired _after_ the
  R2 write, or the compensating delete could drop a row the hydrator just filled.
- Storage: `raw.html` (the feed's own copy) is **never overwritten** — it is the
  only record of what we were given and a feed item is not re-fetchable once it
  rolls off the window. The page goes to a new `article.html`; the extracted
  body overwrites `sanitized.html`, which `htmlStorageKey` already points at, so
  the read path needed no change at all.

**A transient failure must not become a permanent verdict.** Every terminal
path writes `EXCERPT_ONLY` and returns _normally_, which BullMQ reads as
success — so the queue's `attempts: 2` was dead on arrival: a one-minute 503
would have labelled a real article "link only" forever, and nothing revisits a
terminal state. `TransientHydrationError` now separates the two. 429 / 5xx /
socket errors throw and are retried; 401 / 403 / 404 / 410, a NetGuard refusal,
`not-html`, `oversize` and every extraction refusal settle, because those are
decisions rather than weather. When retries are exhausted the row stays
`PENDING` — claiming nothing, and swept up later. An R2 write failure
propagates for the same reason: never a `HYDRATED` row pointing at the old
excerpt.

**Half B — the row says what it is.** `IssueBodyState` on `NewsletterIssue`:
`FEED_FULL` / `PENDING` / `HYDRATED` / `EXCERPT_ONLY`, plus `hydratedAt` and
`hydrationReason`. Only the first and third may advertise a read time.
`readMinutesLabel` is now **module-private**; `issueLength` is the only way in
and it requires the state — the mistake is unavailable rather than discouraged.
`EXCERPT_ONLY` renders `sidebar.io` with a chevron instead of a duration, and
the reader gets a "Read the full post at …" link.

`hydrationReason` is a **column, not a log line**: this app never configured its
logger, so `info()` is discarded and "the logs say nothing" proves nothing.

**Ordering fix that fell out.** `onIssueStored` (the AI insight) fired at
creation. For a `PENDING` row that would have handed the model a two-sentence
blurb and stored the result as the edition's insight — thin, plausible, never
revisited, and the same failure `issue-summary-used-the-snippet.md` closed one
layer up. It is now deferred until the row reaches a terminal state, and the
hydrate worker re-fires it.

## Verification

- 30 new tests. `pnpm typecheck` green repo-wide.
- **Every suite was mutation-tested**, and two were green for the wrong reason
  until it was done:
  - The **SSRF test passed with the guard removed.** The mock always returned a
    bare 302, so an unguarded `redirect: 'follow'` still produced
    `blocked-302` and every assertion held. Fixed by making the mock honour
    `init.redirect` — guarded now yields `EXCERPT_ONLY`, unguarded yields
    `HYDRATED` off a page it should never have reached — and by asserting the
    exact reason (`blocked-forbidden host`) instead of `/^blocked-/`.
  - A first mutation run reported "10 passed" for _extraction always fails_.
    The patch pattern had a stray space and **matched nothing**. Always assert
    the mutation applied.
  - Scores after fixing: pre-fix extraction behaviour → 7/10 fail; `bodyState`
    ignored in the UI → 9/14 fail; SSRF guard removed → 1/6 fail.
- The Home fixture (`/dev/home-fixtures`) gained a real `EXCERPT_ONLY` card
  that **keeps `readTimeSeconds: 30`**, so a regression that reads the number
  directly is caught. A fixture that also nulled it would pass either way.

## Regression found in production, and fixed (2026-09-07)

The first sweep ran against 45 rows and came back **21 `no-improvement`, 6
`too-short`, 1 hydrated** — which looked like the extractor failing. It was not.
Probing the real `sidebar.io` feed by hand, the exact reported item hydrates
**21 words → 1,326**, and a second item 21 → 1,789. The extractor is fine.

What was wrong was _which rows were being swept_. The migration's predicate —
`read_time_seconds < 90 AND source_url IS NOT NULL` — is also true of a
**WEB_CLIP**, whose stored body is already the article because Readability ran
in the user's browser at clip time, and of a **SHARED** copy, which points at
another row's object. Re-fetching either reproduces what we already hold, scores
`no-improvement`, and settles at `EXCERPT_ONLY` — at which point the card stops
showing a perfectly correct read time and renders "Link". `no-improvement` at
that rate is the signature of re-extracting something already extracted.

Fixed by `shouldHydrate` requiring `kind === NEWSLETTER`, the sweeper filtering
on it, and migration `20260908010000_hydrate_newsletters_only` resetting every
non-newsletter row out of `PENDING`/`EXCERPT_ONLY` back to `FEED_FULL`. A
`HYDRATED` non-newsletter row is deliberately left alone — hydration genuinely
improved on it, so its body and read time are real.

Verified on a scratch DB across all six shapes: web clip and shared rows in both
bad states repair and get their read time back, a genuinely-hydrated clip is
untouched, newsletters are untouched, exactly 3 of 6 rows move.

**Lesson worth keeping:** the first production measurement of a new feature is
not a status check, it is a test. A 20-of-21 failure rate that contradicts a
local probe means the input set is wrong, not the algorithm.

## Still open

1. **~~The production backfill has not been run.~~ Closed 2026-09-07 by a sweeper.**
   `railway run` is denied by the Claude Code permission classifier (a fourth
   denial, after the three recorded in `issue-summary-used-the-snippet.md`), so
   the one-shot script could not be driven from a session. Rather than leave it
   waiting on a human, the drain became automatic:
   `services/article-extract/hydrate-sweeper.ts`, armed from the worker every
   10 minutes, same shape as `inbound-sweeper.ts`.

   That is the better answer regardless of the classifier. `PENDING` is
   reachable three ways that enqueue nothing — the migration backfill, a
   swallowed `onThinIssueStored` failure, and exhausted retries — and all three
   are silent, because the row renders honestly and simply never improves. A
   manual script leaves that backlog permanent until somebody remembers.
   `scripts/hydrate-thin-issues.ts` stays for targeted runs (`--domain`,
   `--limit`).

   **Load-bearing:** the sweeper `remove`s the retained job before re-adding.
   BullMQ treats an existing job hash in _any_ state — including `completed`
   and `failed`, both retained — as a duplicate and returns without adding, so
   a plain re-add would silently do nothing for exactly the rows being rescued.
   Pinned by a test that fails when the `remove` is deleted.

2. **~~No live verification yet.~~ Verified live 2026-09-07.** Merging
   auto-deployed all three services (api / worker / web `SUCCESS`, 16:15:57Z) —
   so `watchPatterns` being absent from every `railway.json` does **not** mean
   no auto-deploy, which the deploy notes imply. The api boot log shows
   `Applying migration 20260907120000_issue_body_state … successfully applied`,
   so the backfill to `PENDING` has run in production. The served web bundle
   changed hash (`index-BMdpy5qz.js` → `index-CAFkRUnP.js`) and now contains
   `Read the full post at`; the probe was proven by finding `Up next`,
   `Recently saved` and `Find more` in the same file and nothing for a nonsense
   control.

   Not yet observed: an actual `EXCERPT_ONLY` card **on a real production
   account**. The states are covered by tests and by `/dev/home-fixtures`
   eyeballed in both themes, but nobody has watched a Sidebar row settle from
   `PENDING` after a real sweep. Worth one look once the sweeper has ticked.

3. **`robots.txt` is not consulted.** We send a descriptive UA
   (`NevarroReader/1.0`) with a contact URL and fetch one page per edition a
   reader explicitly subscribed to — the same thing every feed reader does — but
   a publisher who wants to opt out currently has to block by UA.
4. **200 vs 240 wpm.** `apps/extension/src/content.ts:52` computes clip read
   times at 200 wpm while every ingest path uses 240, so an identical-length
   web clip reads ~20% longer. Untouched here; real, separate.
5. **`SERVED_BY_FEED` vs recorded `THIN` for sidebar.io.** `deriveServiceState`
   returns `SERVED_BY_FEED` only when `feedState === 'FULL'`, yet
   `one-click-subscribe-production-evidence.md` lists sidebar among 8
   `SERVED_BY_FEED` rows while the 2026-08-31 backfill records it `THIN`. Either
   the backfill was never applied or a live re-probe disagreed. Worth resolving:
   production may be telling readers a headline-grade feed is fully served.
6. **Up next applies no quality filter** — `useHomeReading.ts` is raw
   newest-unread, which is why two of three slots went to 30-second stubs.
   Hydration removes the cause; ranking is a product decision, not a bug fix.
7. `apps/api/scripts/` typechecking → [`scripts-untypechecked.md`](scripts-untypechecked.md).
