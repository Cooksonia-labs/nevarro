# Newsletter logo coverage — the residual tail

**Status: Largely Resolved 2026-08-06** — branch `fix/logo-coverage`. Measured miss
rate on the seed catalog went **18% → 6.2%** (14 → 5 of an 80-domain sample), and on
the landing "Try the search" demo (query `tech`, 45 rows) **10 monograms → 3**.

**Update 2026-08-08 — coverage is now self-sustaining** (`fix/logo-auto-resolve`).
The backfill above was a one-shot, so coverage decayed as the catalog grew: every
crawler-grown domain had no logo path at all. A background sweep in the search
service now does it standing — see the "Automation" section at the bottom.

## What shipped

- **Size floor 33 → 32** (`apps/api/src/routes/logo.ts`). 32×32 is the most common
  favicon size, so the floor was rejecting a _real_ mark for ~1 newsletter in 18.
  Google's 16×16 globe still can't clear the floor, so that backstop is intact.
- **Publisher logos.** Substack's search payload carries a ~600px
  `publication.logo_url`; the search service now keeps it
  (`services/search/app/logo_store.py` → `search_newsletter_logo`) and `/logo`
  fetches it when the host is on a publisher-CDN allowlist.
- **`backfill_seed_logos.py`** filled `logoUrl` into 51 of 245 seed entries.
- **A fully transparent mark now 404s** instead of painting an empty bordered box
  that the client can't detect (the `<img>` loads, so `onError` never fires).

## What is still open

**1. Five domains still have no logo anywhere — two of them cannot be fixed.**

| Domain                                            | Why                                                                        |
| ------------------------------------------------- | -------------------------------------------------------------------------- |
| `androidweekly.net`, `menabytes.com`, `wamda.com` | only a 16px favicon exists; deliberately below the floor                   |
| `dbweekly.com`, `nodeweekly.com`                  | Cooper Press — publish **no icon at all**, in any source or their own HTML |

The maintainer chose the 32 floor over accepting 16px ("slightly soft beats initials; blurry
does not"). **100% coverage is not reachable** — the monogram fallback must stay.
Don't delete it, and don't "fix" the floor down to 16 without re-deciding that.

**2. `provider` in the seed catalog under-reports Substack.** Several Substack-hosted
titles are labelled `custom` (e.g. `deeplearningweekly.com`), so the first backfill
pass skipped them; `--all` caught 7 more. Re-run with `--all` after the catalog grows.

**3. The landing demo renders every result, uncapped.** `results.map` in
`apps/web/src/pages/marketing/try-search.tsx`; `/discover/public?q=tech` returns 45,
so one search fires ~45 `/logo` requests against the 300/min asset tier in
`apps/api/src/plugins/rate-limit.ts`. A few searches from one IP — or several
visitors behind one NAT — can 429 and turn _every_ row back into a monogram.
Not fixed: capping the demo is a product call. **This is the most likely way the
fix appears to regress in the wild.**

**4. Observed flake (pre-existing, not from this branch):**
`apps/web/tests/TrySearch.test.tsx > in French > a FR chip fills the input…` failed
once in a full parallel `pnpm --filter @nevarro/web test` run and passed 5/5 in
isolation plus on a full re-run. It sleeps 300ms for a 250ms debounce, which is tight
under load. Worth widening if CI reddens on it.

## Not pursued (measured, then rejected)

- **icon.horse** as a third source: on a miss it returns **HTTP 200 with a 256×256
  grey letter avatar**, byte-identical for domains sharing a first letter
  (`nodeweekly.com` returns the same "N" image as a nonsense domain). Six of its
  eight apparent wins were fabricated. Its placeholder is 256px, so unlike Google's
  globe it clears any size floor and a hash list would rot silently.
- **Fetching each site's own HTML** for `<link rel="apple-touch-icon">`: measured
  near-zero marginal yield over the above (the domains it recovered were already
  recovered), and it would put arbitrary attacker-supplied hosts behind a public,
  unauthenticated endpoint.

---

## Automation (2026-08-08, `fix/logo-auto-resolve`)

`services/search/app/logo_resolve.py` sweeps a bounded batch of catalog domains
every 6h from a FastAPI lifespan task: resolves a logo for domains that have
none, re-checks the ones that do so a rotted URL repairs itself, and records an
attempt on a miss so the permanent tail backs off (1, 2, 4 … capped at 30 days).
Gated by `LOGO_SWEEP_ENABLED`, off by default, on in `services/search/Dockerfile`.

**Why it is not in the crawler.** Nothing schedules the crawler — `python -m
app.crawl.run` is invoked by hand and the Railway cron is still an unchecked box
in `DEPLOYMENT.md:45` / `docs/GO-LIVE.md:123`. A pass added there would never run.

**Measured on the real catalog:**

|                                |                                                                                    |
| ------------------------------ | ---------------------------------------------------------------------------------- |
| full backlog sweep             | 215 domains in **602s**, unattended — 87 resolved, 51 verified, 77 failed          |
| backoff                        | 30 domains swept → **0** re-selected on the next pass                              |
| search latency during a sweep  | **2–17ms** (`asyncio.to_thread`; on the event loop this would stall every request) |
| miss rate                      | **6.2%**, unchanged — same 5 domains                                               |
| landing demo (`tech`, 45 rows) | 43 logos / **2** monograms (was 42/3)                                              |

**Read the miss rate honestly:** the sweep did **not** improve today's number, and
was not expected to. The seed catalog's remaining misses genuinely have no icon in
any source. What the sweep buys is that the number stops _decaying_ — a newsletter
added tomorrow gets a logo without anyone running a script — plus 87 stored marks
that act as a fallback when the favicon caches have nothing.

### Still open

1. **Idle-scale-to-zero stops the sweep.** It is a task inside the web service, so
   a platform that sleeps the container on no traffic never sweeps. Accepted
   trade-off (the alternative needed a Railway cron created by hand). If the
   service is ever configured to sleep, move the sweep to a BullMQ scheduler in
   `apps/api/src/workers/index.ts` beside the CF matrix and feed refresh.
2. **New crawler-grown domains are picked up only after a restart.** The sweep
   reads the in-memory `_catalog`, built at startup. Fine while the crawler isn't
   running; revisit when it is.
3. **A measurement trap, for whoever re-runs the probe:** hitting `/logo` with 8-way
   concurrency from one IP makes Google rate-limit, which reads as a _worse_ miss
   rate (7.5% vs 6.2%) and gets locked in by the negative cache. `stackedmarketer.com`
   looked like a regression and 200s fine serially. **Measure serially.**
4. **Pre-existing, unrelated:** the search service logs
   `AttributeError: 'ResilientConnection' object has no attribute 'cursor'` from
   `_build_entity_layer` on boot (`app/entity_store.py:90` via `db.py:75`). Caught
   and degraded to "catalog entities only", but it means persisted entities never
   load. Not touched here.
