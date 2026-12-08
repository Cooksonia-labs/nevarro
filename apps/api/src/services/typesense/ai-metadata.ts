/**
 * The AI / semantic enrichment contract for the `newsletter_issues` collection.
 *
 * These signals are produced **asynchronously, after** an edition is first
 * indexed — indexing must stay fast and dependency-free (see `indexer.ts`), so
 * it never blocks issue creation on a model call. A later enrichment worker
 * (summariser, embedder, topic/entity extractor) builds an `AiEnrichment` and
 * attaches it with `updateIssueEnrichment`, a partial Typesense update that
 * doesn't re-fetch the R2 body or rebuild the document.
 *
 * Nothing populates these yet — this module and the matching (all-optional)
 * schema fields exist so the AI pipeline can land without a collection
 * migration. Each field maps to a future capability:
 *
 *   - `summary` / `summaryStatus` / `model` → AI newsletter summaries
 *   - `embedding`                           → semantic search + RAG retrieval
 *   - `topics` / `entities`                 → RAG filtering, preference matching,
 *                                             recommendation + agent-based search
 *   - `importanceScore` / `engagementScore` → relevance + personalised ranking
 *
 * No AI SDKs are pulled in here on purpose: this is the shape, not the compute.
 */

/** Lifecycle of the generated summary — lets the UI/worker tell "not generated
 *  yet" apart from "generation failed", and drives retry / re-generation. */
export type SummaryStatus = 'none' | 'pending' | 'ready' | 'failed';

/**
 * Version of the enrichment field set. Bump it whenever the fields below change
 * (new extractor, new embedding model/dimension, reworked scoring) so a
 * re-enrichment pass can find stale documents via
 * `enrichment_version < CURRENT_ENRICHMENT_VERSION`.
 */
export const CURRENT_ENRICHMENT_VERSION = 1;

/**
 * AI-derived metadata for a single edition. Every field is optional: a worker
 * may attach a summary now and an embedding later, or backfill topics alone.
 */
export interface AiEnrichment {
  /** Topic tags (facetable) — preference matching, RAG filtering, rec ranking. */
  topics?: string[];
  /** Named entities (people / orgs / products / places), facetable. */
  entities?: string[];
  /** Generated summary — searchable, and shown in digests / result snippets. */
  summary?: string;
  /** Where the summary is in its lifecycle. */
  summaryStatus?: SummaryStatus;
  /** Model / provider that produced the summary + embedding (provenance). */
  model?: string;
  /** Detected content language (BCP-47-ish, e.g. `en`), for filtering. */
  language?: string;
  /**
   * Externally-computed embedding vector for semantic / hybrid search. Its
   * length must equal the collection's embedding `num_dim` (see
   * `NewsletterIssuesSchemaOptions.embedDimensions`); mismatched vectors are
   * rejected by Typesense.
   */
  embedding?: number[];
  /** 0..1 editorial importance — agent-based search + ranking. */
  importanceScore?: number;
  /** 0..1 aggregate engagement (opens / reads / saves) — personalised ranking. */
  engagementScore?: number;
  /** When the enrichment was produced (unix seconds), for staleness checks. */
  generatedAt?: number;
}
