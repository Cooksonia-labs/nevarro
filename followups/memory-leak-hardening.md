# Memory-leak hardening

**Status: Largely Resolved 2026-08-14** — four fixes landed on
`phase-8/12-memory-hardening`; two deferrals and one measured-but-unfixed
ceiling recorded below.

Driven by `docs/MEMORY_LEAKS.md` (a Memory Leak Prevention Guide written for
this stack), used as an audit checklist against the whole Node/React surface.

## What was wrong, and what changed

### 1. The fixed-window rate limiter was a DoS amplifier — fixed

`apps/api/src/utils/fixed-window.ts`

The sweep only dropped **expired** windows, which bounds a stable client set and
nothing else. Against a spray of distinct keys inside one window there is
nothing to expire, so the map grew without limit _and_ every call past the 10k
threshold rebuilt the whole map — O(n) of blocking work on the `onRequest` hook
that runs ahead of every route. `request.ip` is caller-varied; an IPv6 range
supplies unlimited distinct keys.

Measured, spraying distinct keys at a frozen instant:

| distinct keys | before   | after   |
| ------------- | -------- | ------- |
| 0 → 10k       | 1.7ms    | 1.4ms   |
| 10k → 20k     | 8,782ms  | 22.8ms  |
| 20k → 40k     | 36,781ms | 193.5ms |
| 40k → 60k     | 60,602ms | 165.9ms |
| heap @ 60k    | 128MB    | 5.2MB   |

Now: in-place deletion instead of allocating a replacement map, sweep at most
once a second instead of every call, hard `MAX_TRACKED_KEYS` cap with
least-recently-used eviction. `allow()` re-inserts on touch so map order is LRU.
Covered by `apps/api/tests/fixed-window.test.ts`.

### 2. The CF matrix rebuild loaded the whole interaction table — fixed

`apps/api/src/services/recommendations/cf-engine.ts`, `matrix-builder.ts`

`buildInteractionMatrix` ran an unbounded `GROUP BY` over
`user_issue_events ⋈ newsletter_issues`, materialised every row, mapped it into
a second full array, then `embedUsers` allocated a 512-float vector per user on
top. Peak scaled with the table.

`streamUserVectors` pages the same aggregate on a **keyset cursor over
`(user_id, sender_id)`** — the pair, not user alone, because a user with more
interactions than one page holds would otherwise be skipped to make progress and
silently dropped from the matrix. Paging stops on an _empty_ page, not a short
one, since `HAVING` can trim a page below the limit while rows remain. Both are
regression-tested in `tests/services/cf-matrix-stream.test.ts`.

Measured against `origin/main` on 20k seeded users / 240k events
(`apps/api/scripts/seed-cf-benchmark.mjs`, DB `flimsi_memhard` on the local
Postgres):

- **`main` cannot complete this at all, at any heap size.** The rebuild blows
  Prisma's 5s interactive-transaction default and rolls back. Raised to 10min.
- The generator alone drains all 20k users at an **18.7MB peak inside a 32MB
  heap** — the build side is now bounded by batch, not user count.
- End to end the rebuild completes at 20k users in a **48MB** old-space heap.

### 3. Two BullMQ queues retained completed jobs forever — fixed

`createCfMatrixQueue` and `createFeedRefreshQueue` had no `defaultJobOptions`;
BullMQ retains completed jobs indefinitely by default. Given the same
`removeOnComplete: 1000, removeOnFail: 5000` as the four sibling queues.

### 4. No production heap ceiling, no heap telemetry — fixed

Nothing in `apps/api` called `process.memoryUsage()`, and neither Dockerfile set
a heap limit. Added `utils/memory-report.ts` (a `memory_snapshot` pino line,
gated on `MEMORY_REPORT_INTERVAL_MS`, default 0 = off, unref'd timer, stopped on
shutdown, wired into both entry points) and `NODE_OPTIONS` heap caps in both
images. Verified in the built image: `heap_size_limit` 560MB with
`--max-old-space-size=512` (the flag caps old space; the reported limit also
covers the new-space semi-spaces).

## Still open

- **The rebuild's heap ceiling — re-measured 2026-08-14, and the diagnosis
  below was wrong.** `scripts/bench-cf-persist.ts` now makes this repeatable.

  Protocol: descend `--max-old-space-size` and count completions over N trials,
  because peak `heapUsed` measures how lazy GC was allowed to be, not the live
  set. The 40MB boundary is genuinely non-deterministic — single runs there
  disagree with each other, which is why everything below is k/N.

  | Hypothesis                                         | Result at 20k users                      |
  | -------------------------------------------------- | ---------------------------------------- |
  | Baseline                                           | 48MB **3/3**, 40MB 2/3, 32MB 0/3         |
  | Prisma query-event logging with no listener        | 40MB **2/3** — identical to baseline     |
  | Removing the interactive transaction entirely      | 40MB **1/3** — no better, arguably worse |
  | `Float32Array.join` instead of `Array.from().join` | 40MB **3/3** — the only one that helped  |

  **So the recorded claim that "the retention is inside Prisma's interactive
  transaction" is not supported.** Removing the transaction does not lower the
  ceiling. Nor does `db.ts`'s unconditional `emit: 'event'` logging, which was
  the other plausible culprit.

  The claim that "shrinking batches 2000 → 200 changed nothing" is also wrong,
  but in a subtler way. Peak _does_ fall with batch size — 80.4MB → 54.3MB →
  47.9MB at batch 2000 / 200 / 50 under a 96MB cap — while the **ceiling does
  not move at all** (batch 50 still fails at 32MB). Peak and ceiling are
  different measurements and this is a good example of why quoting peak alone
  misleads.

  Where the memory actually is, as far as this went: the generator alone drains
  20k users at a 20MB ceiling (~15–18MB peak), and module imports plus a Prisma
  client cost ~12MB. A heap trace through the pipeline plateaus at 35–43MB
  rather than climbing with row count, while RSS sits at 175–213MB — i.e. much
  of the cost is in the Prisma engine, off-heap, where `--max-old-space-size`
  has no say. **The precise cause is still unidentified.**

  **Not done, deliberately: the staging-table rewrite.** It was designed (load
  batches in autocommit, swap server-side in one short transaction) and then
  dropped, because its entire premise is the interactive-transaction hypothesis
  that measurement rejected — and the probe that removes the transaction was the
  _worst_ variant tested. Shipping a large, risky change on a disproven premise
  would have been the wrong call. Anyone revisiting should start from the
  profiler, not from `$transaction`.

  Scaling, measured rather than assumed: the ceiling is 48MB at 20k users and
  64MB at 100k. It grows, but sub-linearly — 5x the data costs 1.33x the heap.
  Against the 512MB production cap that is roughly 8x headroom at 100k users.

- ~~**The 100k SLA benchmark still hasn't been run**~~ **Run 2026-08-14 — it
  passes.** 100,000 users / 1.2M events, rebuilt at the production
  `--max-old-space-size=512`: **119.8s**, peak heap 123.7MB, peak RSS 213.0MB.
  The acceptance criterion in `3.2-recommendations-v2-loose-ends.md` is <10 min
  at N=100k, so this clears it with roughly 5x headroom on time and 4x on heap.
  Reproduce with `node scripts/seed-cf-benchmark.mjs 100000 12` then
  `scripts/bench-cf-persist.ts --database-url ...`.
- ~~**`cf-engine.ts` `recommendFromNeighbours` rebuilds a global sender →
  subscriber-count Map on every recommendation request.**~~ **Fixed
  2026-08-14.** (The function is `cfCandidatesForUser`; `recommendFromNeighbours`
  is a stale name.) Folded into the candidate query as a correlated subquery
  scoped to the candidate senders — identical output, since `COUNT(*)` over an
  empty set is 0, exactly what `map.get(id) ?? 0` produced.

  Required `@@index([senderId, status])`: `subscriptions` had no sender_id-
  leading index at all. Measured on 510k ACTIVE subscriptions, ~200 candidates,
  3 runs each — old 30–38ms, new ~17ms, **new without the index ~3,370ms**, i.e.
  ~200x worse than what it replaced. The two ship together.

- ~~**`services/search` (Python/FastAPI) was not audited.**~~ **Audited and
  fixed 2026-08-14.** Three module-level containers were unbounded by
  construction, each keyed on something a caller chooses:

  | Where                                       | What it held                         | Now                           |
  | ------------------------------------------- | ------------------------------------ | ----------------------------- |
  | `logo_store._recorded`                      | every publisher domain seen, forever | `BoundedSet(20_000)`, LRU     |
  | `analytics.InMemorySearchAnalyticsStore`    | one row per distinct query, forever  | `BoundedDict(50_000)`, LRU    |
  | `live_discovery` + `entity_live` TTL caches | `.clear()` on hitting the 512 cap    | `evict_to_cap`, one at a time |

  `logo_store` is the sharpest: the live leg pulls from Substack's open catalog,
  so the domain space is whatever anyone ever searches for, and nothing could
  ever remove an entry. The analytics store is the subtlest — its module
  docstring calls it bounded, and it is, against _volume_ (one row per query
  rather than per search) but not against _cardinality_, which is the axis that
  actually grows.

  The two caches were never a leak — `.clear()` does bound memory — but it
  discards 511 warm entries to make room for one, so every fill cycle ends in a
  burst of simultaneous misses. `evict_to_cap` bounds identically without the
  cliff.

  Shared pieces live in `app/bounded.py`. Eviction is insertion-order (`dict`
  has guaranteed it since 3.7) with `move_to_end` on write for LRU. Evicting on
  **write** rather than on insert is the load-bearing choice for analytics: a
  query that keeps being searched keeps its place, so the long tail is what
  falls off. Dropping a popular row while keeping 49,999 one-off typos would be
  a correctness regression dressed as a memory fix — `test_bounded.py` pins it.

  Measured at 200k distinct domains: plain `set` holds all 200,000 at a 12.58MB
  peak and keeps climbing; the capped one holds 20,000 at 3.09MB and stays flat.
  **The absolute numbers are modest today — the fix is the ceiling, not the
  current size.**

  Also gave the service a shutdown path: the warm `httpx.Client` in
  `live_discovery` was never closed and `_lifespan` only cancelled the logo
  sweep, so there was no teardown hook at all for anything that later needs one.

  Python suite after: **295 passed, 1 skipped.**

- **Still not audited in `services/search`:** the `InMemory*` fallbacks for
  subscriptions, alerts and entities (same no-`DATABASE_URL` shape, but bounded
  by real user/entity count rather than by query cardinality, so lower risk),
  and whether `logo_resolve.py`'s per-sweep `httpx.Client(...)` calls are all
  context-managed.
- ~~**`lib/i18n/language.tsx` fetches `/geo` in an effect with no
  `AbortController`.**~~ **Closed 2026-08-14.** The `cancelled` flag guarded the
  setState but nothing stopped the request, so cleanup looked complete and
  wasn't. Still can't fire in practice — the provider wraps the app and never
  unmounts — which is precisely why it was worth closing: it's the shape of bug
  that only bites once the component _does_ get remounted, at which point
  nothing about the symptom points back here.

## What was already right (verified, don't re-audit)

- Prisma is a real singleton — `new PrismaClient()` appears in app code only in
  `db.ts`; the rest are seeds, scripts and test helpers.
- `services/unsubscribe/playwright-unsub.js` closes Chromium in a `finally`.
- The Ask SSE heartbeat (`routes/ask.ts`) unrefs its timer _and_ clears it on
  `reply.raw` close.
- `workers/index.ts` shutdown closes every worker and queue, then disconnects
  Prisma.
- The `/logo` cache is capped with eviction; the Typesense reindex is
  cursor-paged.
- Web listener hygiene: every `addEventListener` inside a component effect has a
  matching removal. The three files with lopsided counts are fine —
  `lib/theme.ts` and `lib/delight/prefs.ts` bind once at app scope behind a
  guard, `lib/reader/images.ts` uses `{ once: true }`.

## Environment left behind

- `flimsi_memhard` now holds the **100k**-user seed (1.2M events, plus 600k
  synthetic subscriptions added to measure the novelty-damping query). Re-seed
  to 20k with `node scripts/seed-cf-benchmark.mjs 20000 12` if you want the
  smaller fixture back.
- Benchmark database `flimsi_memhard` on the local Postgres (`flimsi-postgres`,
  port 5432), seeded with 20k users. Drop it whenever.
- Two worktrees: `~/repos/flimsi-memhard` (the branch) and `~/repos/flimsi-cfbase`
  (detached at `origin/main`, the benchmark control). Left in place — worktree
  cleanup is the owner's call.
