# Typesense catalog search — loose ends

**Status: Open (increment 1 built + verified locally; not merged)** — Branch
`feat/typesense-catalog-search`. This is the first increment of an intended
migration of newsletter search onto Typesense. It moves the **catalog search
(`/discover`)** onto Typesense behind an automatic fallback; **DuckDuckGo still
powers live web discovery (`/search/web`)** and is untouched.

## Why Typesense isn't a straight DuckDuckGo swap

DuckDuckGo (`ddgs`) does **live open-web discovery** — finding newsletters that
aren't in Flimsi's catalog by searching the whole internet (`/search/web`,
`/discover/public/web`). Typesense only searches documents you've indexed, so it
can't replace live discovery on its own. It _is_ the right backend for the
**catalog** index (`/discover`), which is what increment 1 does. Fully retiring
DuckDuckGo requires a crawled newsletter corpus in Typesense to preserve
discovery (see "Remaining", below).

## Done in increment 1 (verified locally)

- `services/search/app/typesense_index.py` — `TypesenseCatalogIndex`, same
  `.search(query, limit, region) -> list[SearchHit]` interface as
  `NewsletterSearchIndex`. Typesense does matching/ranking; the in-memory
  `Catalog` stays the source of the rich `Newsletter` objects (wire response
  byte-identical). Ranking = `_text_match` (typo + prefix aware) with an
  authority+popularity `rank_score` tiebreak baked in at index time. Region
  words map to a Typesense facet (`extract_region`/filler-stripping reused from
  `search.py`, so "popular canadian newsletters" behaves as before).
- `app/main.py` — `_build_index()` prefers Typesense when `TYPESENSE_HOST` is
  set, else falls back to the in-memory BM25 index (also on any Typesense error
  at startup). `/health` now reports `search_backend: typesense|bm25`.
- `app/config.py` — `TYPESENSE_*` settings.
- `scripts/reindex.py` — out-of-band rebuild (`--recreate` for schema changes).
- `docker-compose.yml` — `typesense` service (dev key `flimsi-dev-typesense-key`).
- `.env.example`, `services/search/README.md` — documented.
- Tests: `tests/test_typesense_index.py` — 14 hermetic (fake client) + 1 opt-in
  live (`TYPESENSE_TEST_HOST`). Full suite: **143 passed, 1 skipped**. Verified
  end-to-end against a real Typesense (27.1) over the 245-entry seed: author
  search, region facet, prefix-as-you-type, and browse-by-authority all work;
  `/health` + `/discover/public` served over HTTP with `search_backend:typesense`.

## Remaining

1. **Semantic ranking in the Typesense path.** `SEMANTIC_ENABLED` currently only
   affects the in-memory fallback — the Typesense path is keyword+authority only.
   Add a vector field (precompute model2vec embeddings at index time) + hybrid
   `query_by` to reach parity. The service logs a warning when both are set.
2. **The DuckDuckGo replacement itself (next increment).** To retire DDG,
   populate Typesense with a crawled newsletter corpus (build out
   `services/search/app/crawl/`) so `/search/web` — or a unified `/discover` —
   can serve open-web newsletters from the index instead of a live DDG call.
   Then remove `ddgs` + `DuckDuckGoWebSearchProvider`.
3. **CI.** `tests/test_typesense_index.py` is hermetic (mocked), so the
   "Search service tests (Python)" gate stays green with no Typesense container.
   If future tests need a live server, add a `typesense` service to that CI job
   (the live test already gates on `TYPESENSE_TEST_HOST`).
4. **Deploy (Railway).** Add a Typesense service (Docker image + a **persistent
   volume**, or Typesense Cloud) and set `TYPESENSE_*` on the search service.
   The collection is derived (rebuildable from Postgres + seed via
   `reindex.py`), so no backup is critical, but it must be reindexed on first
   deploy (startup does this idempotently). Document in `docs/DEPLOY.md`.

## Safe resume

```bash
git switch feat/typesense-catalog-search        # or its worktree
docker compose up -d typesense                   # local Typesense on :8108
cd services/search && . .venv/bin/activate
TYPESENSE_HOST=localhost TYPESENSE_API_KEY=flimsi-dev-typesense-key \
  python scripts/reindex.py --recreate
python -m pytest -q                              # 143 passed, 1 skipped
```
