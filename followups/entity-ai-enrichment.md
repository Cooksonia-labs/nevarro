# Entity AI enrichment — needs an ANTHROPIC_API_KEY

**Status: Deferred (waiting on a key).** Everything else in the entity discovery
layer is built and merged (increments 1–4′: #275 foundation, #276 persistence +
Typesense collections, #277/#278 rich capture, #<this> embeddings). This is the one
remaining slot that genuinely needs an LLM — deliberately left dormant rather than
shipping untested code.

> **Correction, 2026-07-29.** "Dormant behind `settings.anthropic_api_key`" reads
> as though the LLM path is written and merely switched off. It isn't. On current
> `origin/main`, `anthropic_api_key` appears exactly **once** in the whole
> `services/search/` tree — its declaration at `app/config.py:48`. Nothing reads
> it, and `crawl/enrich.py` is purely heuristic HTML metadata extraction with no
> model call. So setting a key changes **nothing** here: this is unbuilt work, not
> deferred activation. The statistical fallback described below is real and does
> run. See `docs/AI_ACTIVATION.md` §3 for what a key does and does not turn on.

## What runs today WITHOUT a key (the statistical fallback)

- **Semantic entity search + related entities** — via the local `model2vec`
  embedder (no API), gated by `SEMANTIC_ENABLED`. `EntitySearchIndex(graph,
embedder=…)` blends BM25 + cosine; `EntitySearchIndex.related()` ranks similar
  entities by embedding cosine.
- **Classification / topics** — the keyword `classify()` in `crawl/enrich.py`.
- **Author capture** — OG/JSON-LD/RSS extraction (crawler) + Substack profile
  fields (live).

## What the LLM slot adds (when the key lands)

1. **Summaries** — a one-line "what is this" for each creator/publication.
2. **Hard classification / topic-tagging** — beyond keyword matching.
3. **Entity resolution / dedupe** — the genuinely hard case an LLM helps with:
   deciding that "Naval" (a publication's author_name) and "Naval Ravikant" (the
   canonical profile) are the **same person**, and merging them (with aliases).
   Statistical fallback keeps them separate today; semantic search mitigates it.

## Where it plugs in

- **Config:** `settings.anthropic_api_key` (in `services/search/app/config.py`,
  empty by default, `TODO(add a key)` there). Nothing consumes it yet.
- **Build:** a new `app/enrichment/` module with a small pluggable LLM client
  (mirror how `apps/api` uses Anthropic for `/ask`); when the key is set it enriches
  entities and writes to the empty Typesense placeholders (`summary`,
  `importance_score`, `enrichment_version`) + the entity store; when unset it no-ops.
- **Run:** as a bounded pass in the crawl job (like `enrich_domains`), not on the
  request path.

## To resume

Set `ANTHROPIC_API_KEY` for the search service, then build `app/enrichment/` behind
`settings.anthropic_api_key` with a statistical no-op fallback so CI never calls the
API. Start with entity-resolution/dedupe (highest value) then summaries.
