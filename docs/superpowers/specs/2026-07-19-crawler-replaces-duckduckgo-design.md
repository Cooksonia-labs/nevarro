# Crawler-backed discovery — replace DuckDuckGo with Typesense

**Status: Approved (architecture) · 2026-07-19 · branch `feat/crawler-*`**

Retire the live DuckDuckGo open-web leg from newsletter discovery and make a
**crawler-grown, Typesense-backed catalog** the single source of open discovery.
Multi-PR system; this spec is the whole destination, phased into shippable PRs.

## Goal

A search like "gaming" should return dozens of real, relevant newsletters from
our **own** index — no per-query call to an external web search — so that:

- discovery is fast, private, and not at the mercy of a third party's rate limits, and
- DuckDuckGo (`ddgs`) can be **deleted from the repo entirely**, ending the recurring
  "what are we actually using?" confusion.

## Honest constraints (read first)

1. **A crawler cannot instantly match DuckDuckGo's cold-start breadth.** DDG searches
   the whole live web; the catalog only contains what we've crawled + enriched + indexed.
   Coverage grows over time and with each harvest source. This is the same "honest scope"
   the original search spec called out.
2. **DuckDuckGo is deleted LAST, not first.** Removing it before the catalog has real
   coverage would re-break open discovery exactly like #217 did (which is why #235 blended
   DDG back). The deletion PR is gated on a measured coverage bar (below).
3. **Politeness / ToS.** Harvesting platform discovery pages (Substack, beehiiv, Ghost) is
   ToS-gray and HTML-brittle. We respect `robots.txt`, rate-limit per host, identify our UA,
   and isolate each source behind a small adapter so one breaking doesn't sink the crawl.

## Current state (what exists)

`services/search/app/crawl/` already implements a **citation-graph expander**:

- `extract.py` — outbound link domains from stored issue HTML (stdlib, pure).
- `providers.py` — newsletter-platform fingerprints (domain suffix + generator meta).
- `expander.py` — `discover_from_issues`: linked domain already known → PageRank edge;
  else fingerprints-as-newsletter → `DiscoveredNewsletter(domain, provider, referrers)`.
- `store.py` — `PostgresDiscoveredStore` persists to `search_catalog_newsletter`
  (**domain, provider, referrers** only); `_to_newsletter` fabricates a **placeholder**
  name (`domain → Title Case`) and description (`"Discovered newsletter on {provider}"`).
- `job.py` / `run.py` — cron entrypoint (`python -m app.crawl.run`), reads issues from
  Postgres+R2, merges discoveries into the catalog, recomputes PageRank.
- `main.py._build_catalog` folds `store.load_all()` into the catalog at startup, so
  discovered newsletters are **already searchable via `/discover`**.

Two gaps block "replace DDG": **breadth** (discovery is bounded by our own citation graph)
and **findability** (placeholder metadata — a gaming newsletter won't match "gaming").

## Architecture — offline crawler → Typesense catalog → `/discover`

Discovery is already served by `/discover` over the catalog. So this is not a new query
path; it is **growing the catalog until `/discover` alone answers open discovery**, then
removing the DDG leg. Four layers:

### 1. Harvest (breadth) — `app/crawl/sources/`

New package of source adapters, each `() -> Iterable[Candidate]` where
`Candidate = (domain, provider, source_name)`:

- `citation` — the existing expander (kept).
- `seed` — expand the curated seed JSON with more well-known newsletters.
- `substack` — Leaderboard + category pages.
- `beehiiv` — Discover.
- `ghost` — Explore.
- `directories` — a small allowlist of public newsletter directories.

Each adapter: fetch listing HTML (injectable fetcher), parse out newsletter links, map to
a normalized domain + provider. Politeness (`robots.txt`, per-host rate-limit + backoff,
identifying UA) lives in a shared `fetcher` helper. Dedup by normalized domain across all
sources. Adapters are pure parsers over fixture HTML in tests; the network fetch is injected.

### 2. Enrich (findability) — `app/crawl/enrich.py`

For each candidate domain not yet enriched: fetch its home/signup page and extract
**real** metadata:

- `name` — `og:site_name` → `<title>` (cleaned via `web_search.clean_name`).
- `description` — `og:description` → `<meta name=description>` → first meaningful paragraph.
- `category` — coarse keyword match of name+description against the existing category
  taxonomy (`INTEREST_TOPICS`), else `"uncategorized"`.

Pure extraction (`html -> EnrichedMeta`) is unit-tested with fixture HTML; fetch is injected.
Enrichment is bounded per run and re-tried on later runs for still-placeholder rows.

### 3. Index (Typesense)

- The catalog `_index` runs on **Typesense** in prod (already supported via `TYPESENSE_HOST`;
  in-memory BM25 stays the dev/CI fallback). `TYPESENSE_*` provisioned in dev + prod.
- The crawl job **reindexes Typesense** after a run (`TypesenseCatalogIndex.reindex`) so
  newly harvested/enriched newsletters are immediately searchable; startup reindex already
  covers the boot path.

### 4. Cutover + delete DuckDuckGo (final, gated)

Once the coverage bar is met, one PR removes DDG:

- delete `app/live_web.py` (DuckDuckGo + Brave providers + their newsletter filter);
- drop the `live` leg in `db.py.get_web_search_provider` (leaving the internal Typesense
  `newsletter_issues` leg on `/search/web`);
- remove the `/discover/public/web` endpoint (anonymous DDG leg);
- strip `ddgs` from `requirements.txt`; remove `LIVE_WEB_ENABLED` / `BRAVE_API_KEY` config
  and `.env(.example)` entries;
- delete `tests/test_live_web.py`; update `test_web_search.py` blend tests;
- frontend: drop `usePublicWebNewsletterSearch` + the landing web-leg merge; the authed
  `/search/web` internal leg (`useWebNewsletterSearch`) stays;
- update `docs/TYPESENSE.md`, `docs/DEPLOY.md`, `docs/GO-LIVE.md`, memory.

Net after cutover: `/discover` (Typesense catalog, crawler-grown) is the breadth source;
DDG is gone from the repo.

## Data model

Extend `search_catalog_newsletter` (migration = additive `ALTER … ADD COLUMN IF NOT EXISTS`,
so existing rows keep working):

| column                      | type             | note                                 |
| --------------------------- | ---------------- | ------------------------------------ |
| `domain`                    | TEXT PK          | existing                             |
| `provider`                  | TEXT             | existing                             |
| `referrers`                 | INT              | existing (citation popularity prior) |
| `name`                      | TEXT NULL        | enriched; null → placeholder label   |
| `description`               | TEXT NULL        | enriched                             |
| `category`                  | TEXT NULL        | enriched; null → `uncategorized`     |
| `source`                    | TEXT NULL        | which harvester found it             |
| `enriched_at`               | TIMESTAMPTZ NULL | null → still needs enrichment        |
| `created_at` / `updated_at` | TIMESTAMPTZ      | existing                             |

`_to_newsletter` uses enriched fields when present, else the current placeholder.

## Coverage gate (authorizes the DDG-deletion PR)

A `scripts/coverage_report.py` runs a fixed set of representative topic queries
(`gaming`, `ai`, `finance`, `cooking`, `politics`, `climate`, `design`, `sports`, …) against
the Typesense catalog and reports hits per query. **Bar: every probe query returns ≥ 15
distinct, enriched (non-placeholder) newsletters.** The deletion PR is not opened until the
bar is met on a real crawled index.

## Phasing (PR by PR)

1. **Enrichment** — `enrich.py` (pure extract + injected fetch), store schema + `_to_newsletter`
   using real metadata, wire into `run.py` (bounded, polite), tests. _No behavior change to
   the live leg; discovered newsletters become topic-searchable._
2. **Harvest sources** — `app/crawl/sources/` adapters (citation kept, + seed/substack/beehiiv/
   ghost/directories), shared polite `fetcher`, dedup, wired into `run.py`. Fixture-HTML tests.
3. **Typesense at scale** — provision `TYPESENSE_*`; crawl-job reindex hook; ops docs.
4. **Coverage gate + cutover** — `coverage_report.py`; once green, delete DDG (§4 above).

Each PR independently green (lint/typecheck/tests) and merged before the next.

## Testing

- Pure-logic unit tests: enrichment extraction, each source parser (fixture HTML → domains),
  dedup, category mapping, coverage-gate metric. Network stays out of unit tests (injected
  fetchers); one opt-in live smoke per external source.
- Existing crawl tests (`test_crawl*.py`) stay green through phase 1–3.

## Out of scope (v1)

- A literally-exhaustive index of every newsletter on Earth.
- Per-user personalized discovery ranking (recommendations stay separate).
- Full-content indexing of crawled newsletters' issues (we index catalog metadata; the
  `newsletter_issues` edition index is unchanged).
