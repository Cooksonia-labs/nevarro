# Crawler replaces DuckDuckGo — loose ends

**Status: Code complete (2026-07-19) — operational rollout pending**

DuckDuckGo has been fully removed from the repo; open newsletter discovery now
runs on the crawler-grown, Typesense-backed catalog. What's left is operational,
not code.

Design: [`docs/superpowers/specs/2026-07-19-crawler-replaces-duckduckgo-design.md`](../docs/superpowers/specs/2026-07-19-crawler-replaces-duckduckgo-design.md).

## Shipped (all merged to `main`)

- **#254** — enrichment: discovered newsletters get real name/description/category
  (`app/crawl/enrich.py`), so they're findable by topic, not just domain.
- **#255** — harvest sources: `app/crawl/sources/` pulls newsletters from platform
  discovery pages + directories (polite fetcher: robots + per-host rate-limit).
- **#256** — the crawl job reindexes Typesense after growing the catalog.
- **#257** — coverage gate: `scripts/coverage_report.py` (bar: ≥15 enriched hits per
  probe topic) — the objective check for "is the catalog broad enough".
- **#258** — remove DuckDuckGo: deleted `live_web.py` (DDG + Brave + filter), dropped
  the live leg in `db.py`, removed `/discover/public/web`, stripped `ddgs`,
  `LIVE_WEB_ENABLED`, `BRAVE_API_KEY`, and the frontend public web-leg.

## Open — operational (not code)

1. **Provision Typesense** (`TYPESENSE_*`) in dev + prod. Until then the search
   service runs on the in-memory BM25 fallback (fine for the seed catalog, but
   the crawler's growth only persists/scales through Typesense). See
   [`docs/TYPESENSE.md`](../docs/TYPESENSE.md).
2. **Run the crawler cron** (`python -m app.crawl.run`) against real Postgres + R2
   so it discovers, harvests, enriches, and reindexes. Discovery breadth for
   niche topics grows only as this runs.
3. **Watch the coverage gate.** `python services/search/scripts/coverage_report.py`
   exits non-zero until every probe topic clears the bar. On the seed-only catalog
   today it fails (12/16 topics low: gaming, climate, music, …) — that's expected
   and is the signal that the crawler still needs to fill coverage in. It should
   trend to exit 0 as the crawl runs.

## Notes

- `/search/web` still exists as the **internal** Typesense leg over ingested
  editions (`newsletter_issues`); `/discover` (catalog) is the breadth source.
- The remaining `icons.duckduckgo.com` references in the repo are the **favicon
  logo proxy** (a different DuckDuckGo service, from #253) — unrelated to search.
- Harvest source URLs in `app/crawl/sources/registry.py` are a tunable starter
  set; because parsing is generic link-extraction, they can be validated/expanded
  against live pages without code changes.
