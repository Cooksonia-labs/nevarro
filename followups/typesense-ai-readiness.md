# Typesense AI-readiness scaffolding

Status: **Open (scaffolding only, by design)** — schema + contracts are in place;
no AI compute is wired yet (the request was explicitly "prepare the architecture,
do NOT add AI dependencies yet").

Branches:

- `feat/typesense-ts-client` — the `newsletter_issues` (edition) collection, the
  primary AI substrate.
- `feat/typesense-catalog-search` — the `newsletters` (catalog) collection mirror.

## What's in place

**Schema fields (both collections, all optional so nothing breaks / no migration
needed to populate later):** `topics`, `entities`, `summary`/`ai_summary`,
`summary_status` (issues), `ai_model` (issues), `language` (issues),
`importance_score`, `engagement_score`, `ai_generated_at` (issues),
`enrichment_version`.

**Embedding — opt-in, no dimension baked in by default:**

- Issues (`schema.ts`): `newsletterIssuesSchema({ embedDimensions: N })` adds an
  optional `float[]` vector field with `num_dim: N`. The pre-existing
  `autoEmbed` (Typesense server-side embedding) path still exists and wins if
  both are set.
- Catalog (`typesense_index.py`): `TYPESENSE_EMBED_DIMENSIONS` (config, default
  `0` = off) provisions the same optional vector field.

**The enrichment seam:**

- `apps/api/src/services/typesense/ai-metadata.ts` — the `AiEnrichment` contract
  - `CURRENT_ENRICHMENT_VERSION` + `SummaryStatus`. Types/constants only.
- `updateIssueEnrichment(deps, issueId, enrichment)` (`indexer.ts`) — graceful
  **partial** Typesense update so an async worker attaches summary / topics /
  entities / embedding / scores to an already-indexed edition without re-reading
  Postgres or the R2 body. `buildIssueDocument({ enrichment })` folds the same
  fields in at bulk-index time when they're already computed.

Verified end-to-end against a live Typesense: fields accepted, the external
vector field creates, partial-update enrichment attaches, and topic faceting +
summary search + kNN vector search all work.

## What's NOT done (next steps to light up each feature)

1. **Choose an embedding model + dimension.** pgvector already stores a
   `NewsletterSender.embedding` (taste/CF); reuse that model for consistency, or
   pick one (e.g. model2vec potion-base = 256, OpenAI text-embedding-3-small =
   1536). Set `embedDimensions` / `TYPESENSE_EMBED_DIMENSIONS` and **recreate**
   the collection (adding a vector field to an existing collection needs a
   rebuild — `bulkIndexIssues` / `reindex.py --recreate`).
2. **Build the enrichment worker.** A BullMQ job (fits the existing worker) that,
   per new edition: summarises, extracts topics/entities, computes the embedding,
   scores importance/engagement → calls `updateIssueEnrichment`. Wire it into the
   same `onIssueCreated` fan-out that already does indexing + push (see
   `server.ts` / `workers/index.ts`). This is where an AI dependency finally
   enters — keep it isolated to the worker.
3. **Wire query-side semantic/hybrid search.** `/search/web` +
   `/search/autocomplete` (Python) currently do keyword only. Add a
   `vector_query` (kNN) or Typesense hybrid search once embeddings are populated;
   `engagement_score` / `importance_score` are ready to fold into `sort_by`.
4. **User preference matching / recommendations / agent search** consume
   `topics`/`entities`/`embedding` via `filter_by` + kNN — no schema change
   needed once the fields are populated.

Nothing here changes behaviour today: no embedding field exists unless opted in,
and every AI field is empty/defaulted until a worker fills it.
