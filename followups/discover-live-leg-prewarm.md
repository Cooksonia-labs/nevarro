# Pre-warm the landing demo's suggestion-chip queries

**Status: Open — blocked on `fix/public-discover-live-leg` landing first. Do not reorder.**

## The hard dependency (read this before scheduling it)

**Pre-warming must not ship before the cache fix in `fix/public-discover-live-leg`.**

Pre-warming writes cache entries by definition. Before that PR, a live leg whose
first page failed was stored as an authoritative _complete empty_ result for the
full 600s TTL (`complete` was computed as `cursor is None`, and `cursor` starts
as `None`, so a page-1 exception cached `([], complete=True)`). A pre-warm pass
runs the ten most likely first interactions back to back at boot, against an
upstream that rate-limits — so a 429 partway through the sweep would poison
several of the ten chips for ten minutes, immediately after every restart, on
the marketing page. Pre-warming first would convert a rare failure into a
scheduled one.

With the fix in, a failed leg is never cached and a partial one is cached for
30s and never as complete, so a sweep that half-fails simply leaves those
queries cold and the next visitor pays the normal cold cost.

## What to build

Warm the distinct chip queries at startup and refresh on a timer comfortably
under the 600s cache TTL (~8 minutes). Every chip tap then lands on a warm cache
entry — measured at 0.14–0.22s, against 2.6–3.3s cold after the limit cap.

The set is small. Across all twenty locales the chips resolve to **ten** distinct
query strings (`lib/discover/suggested-searches.ts` — labels are localized, the
underlying queries mostly are not):

```
AI · climate · crypto · design · finance · indian startups ·
morning news briefing · popular canadian newsletters · popular newsletters · startups
```

Ten queries every ~8 minutes is ~75 upstream requests an hour.

## Notes for whoever picks it up

- **The cache is in-process.** It dies on every redeploy, which is exactly why
  the warm pass has to run on startup and not only on a timer.
- **It must not run in tests or CI.** Gate it the way `LOGO_SWEEP_ENABLED` is
  gated (baked on in the Dockerfile, off by config default), or `pytest` starts
  hitting Substack.
- **Do not warm from the request path.** A visitor's query should never trigger
  a background sweep of nine other queries.
- Read the query list from `SUGGESTED_SEARCHES` / `LOCALIZED_SUGGESTED_SEARCHES`
  rather than hardcoding a second copy — the web and search services are
  separate deployables, so this will need the list mirrored deliberately, with a
  comment on both sides saying so.

## Also worth knowing

Currently-poisoned cache entries need no manual purge: the cache is in-process,
so deploying the fix clears them.

Local-catalog-first rendering (paint local hits immediately, stream the live leg
in behind) was considered alongside this and **deferred**: the catalog is 245
seed rows with 12 of 16 topics below the coverage bar, and 15 of 16 sampled typed
niche queries have zero local rows. Painting 0–3 rows and then shifting them
reads worse than a skeleton, and makes the catalog look thin on purpose. Revisit
once the crawl cron has grown the catalog.
