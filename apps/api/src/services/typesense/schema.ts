import type { CollectionCreateSchema } from 'typesense/lib/Typesense/Collections';
import type { CollectionFieldSchema } from 'typesense/lib/Typesense/Collection';

/**
 * The `newsletter_issues` Typesense collection — one document per newsletter
 * edition, with its sender/publication fields denormalized on. Matches the
 * design in followups/typesense-collection-design (edition-level, full text
 * from R2, per-user ownership via sender/owner filters).
 *
 * `id` = NewsletterIssue.id, so re-imports upsert cleanly (no duplicates).
 */
export const NEWSLETTER_ISSUES_COLLECTION = 'newsletter_issues';

/**
 * Semantic search is opt-in via one of two embedding strategies (kept off by
 * default so the CRUD/bulk pipeline stays testable without an ML model, and no
 * embedding dimension is baked in until a model is actually chosen):
 *
 *   - `autoEmbed` — Typesense loads a model and generates `embedding` from the
 *     text fields at index + query time (zero app-side compute, but Typesense
 *     carries the model).
 *   - `embedDimensions` — declares an **externally-computed** `embedding`
 *     vector of this many dims that you populate yourself (OpenAI / model2vec /
 *     …) via `updateIssueEnrichment`. Use this when the embedder lives outside
 *     Typesense or you want to share vectors with pgvector.
 *
 * `autoEmbed` wins if both are set (a field can't be both). Turn one on when
 * wiring semantic search / RAG.
 */
export interface NewsletterIssuesSchemaOptions {
  autoEmbed?: boolean;
  /** Embedding model Typesense uses when autoEmbed is on. */
  embedModel?: string;
  /**
   * Dimensions of an externally-computed `embedding` vector field. When set
   * (and autoEmbed is off), adds an optional `float[]` vector field with this
   * `num_dim`, ready for kNN / hybrid search once you populate it. Unset by
   * default → no vector field, no dimension commitment.
   */
  embedDimensions?: number;
}

const DEFAULT_EMBED_MODEL = 'ts/all-MiniLM-L12-v2';

export function newsletterIssuesSchema(
  opts: NewsletterIssuesSchemaOptions = {},
): CollectionCreateSchema {
  const fields: CollectionFieldSchema[] = [
    { name: 'kind', type: 'string', facet: true },

    // Searchable text.
    { name: 'subject', type: 'string' },
    { name: 'snippet', type: 'string', optional: true },
    { name: 'body', type: 'string', optional: true },
    { name: 'sender_name', type: 'string', facet: true },
    { name: 'author', type: 'string', optional: true, facet: true },

    // Filter / facet.
    { name: 'sender_id', type: 'string', facet: true },
    { name: 'sender_domain', type: 'string', facet: true, optional: true },
    { name: 'category', type: 'string', facet: true, optional: true },
    // Set only for inherently per-user issues (WEB_CLIP / SHARED).
    { name: 'owner_user_id', type: 'string', facet: true, optional: true },
    // Eligible for cross-user open discovery (the crawler-grown catalog).
    { name: 'discoverable', type: 'bool', facet: true },

    // URLs — stored for display, not searched.
    { name: 'source_url', type: 'string', optional: true, index: false },
    { name: 'html_storage_key', type: 'string', optional: true, index: false },

    // Dates / numeric — int64 unix seconds so range-filter + sort work.
    { name: 'published_at', type: 'int64', sort: true, optional: true },
    { name: 'received_at', type: 'int64', sort: true },
    { name: 'created_at', type: 'int64', sort: true },
    { name: 'read_time_seconds', type: 'int32', sort: true, optional: true },
    { name: 'sender_rank', type: 'float', sort: true, optional: true },

    // --- AI / semantic metadata (see ai-metadata.ts) -----------------------
    // All optional and off the ingestion hot path: an async enrichment pass
    // (summariser / embedder / topic + entity extractor) populates these after
    // indexing via updateIssueEnrichment. Present now so AI summaries, semantic
    // search + RAG, preference matching, recommendations, and agent-based
    // search can land without a collection migration. Nothing populates them
    // yet — the embedding vector field itself is opt-in (see the options above).
    { name: 'topics', type: 'string[]', facet: true, optional: true },
    { name: 'entities', type: 'string[]', facet: true, optional: true },
    { name: 'ai_summary', type: 'string', optional: true },
    // Lifecycle of the summary: none | pending | ready | failed.
    { name: 'summary_status', type: 'string', facet: true, optional: true },
    // Model/provider provenance for the summary + embedding (display only).
    { name: 'ai_model', type: 'string', optional: true, index: false },
    // BCP-47-ish language tag, for filtering multilingual corpora.
    { name: 'language', type: 'string', facet: true, optional: true },
    // 0..1 scores — sortable for relevance / personalised ranking.
    { name: 'importance_score', type: 'float', sort: true, optional: true },
    { name: 'engagement_score', type: 'float', sort: true, optional: true },
    // Unix seconds the enrichment was produced + the field-set version it used
    // (so a re-enrichment pass can find stale docs). See CURRENT_ENRICHMENT_VERSION.
    { name: 'ai_generated_at', type: 'int64', sort: true, optional: true },
    { name: 'enrichment_version', type: 'int32', optional: true },
  ];

  if (opts.autoEmbed) {
    fields.push({
      name: 'embedding',
      type: 'float[]',
      // `embed` isn't in the typesense-js type defs yet; the server supports it.
      embed: {
        from: ['subject', 'snippet', 'body', 'sender_name'],
        model_config: { model_name: opts.embedModel ?? DEFAULT_EMBED_MODEL },
      },
    } as CollectionFieldSchema);
  } else if (opts.embedDimensions && opts.embedDimensions > 0) {
    // Externally-computed vectors: declare the field (kNN-ready) but keep it
    // optional so documents without an embedding still index. Populated later
    // via updateIssueEnrichment.
    fields.push({
      name: 'embedding',
      type: 'float[]',
      num_dim: opts.embedDimensions,
      optional: true,
    } as CollectionFieldSchema);
  }

  return {
    name: NEWSLETTER_ISSUES_COLLECTION,
    // Recency is the natural default sort (autocomplete, wildcard browse).
    default_sorting_field: 'received_at',
    token_separators: ['.', '-', '_', '/'],
    symbols_to_index: ['+'],
    fields,
  };
}
