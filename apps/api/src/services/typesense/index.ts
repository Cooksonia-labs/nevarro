/**
 * Typesense integration for the API. Public surface:
 *
 *   import { getTypesenseClient, checkTypesenseConnection } from './services/typesense/index.js';
 *
 * Configuration lives in `./config` (the four TYPESENSE_* env vars → client
 * config), the client singleton + connection check live in `./client`.
 */
export {
  DEFAULT_CONNECTION_TIMEOUT_SECONDS,
  getTypesenseConfig,
  requireTypesenseConfig,
  TypesenseConfigError,
  type TypesenseClientConfig,
  type TypesenseNode,
} from './config.js';

export {
  checkTypesenseConnection,
  createTypesenseClient,
  getTypesenseClient,
  resetTypesenseClient,
  TypesenseConnectionError,
  type TypesenseConnectionErrorKind,
  type TypesenseHealth,
} from './client.js';

export {
  NEWSLETTER_ISSUES_COLLECTION,
  newsletterIssuesSchema,
  type NewsletterIssuesSchemaOptions,
} from './schema.js';

export {
  buildIssueDocument,
  enrichmentToFields,
  htmlToText,
  deriveOwnerUserId,
  MAX_BODY_CHARS,
  type IssueWithSender,
  type NewsletterIssueDocument,
  type BuildDocumentOptions,
} from './document.js';

export {
  CURRENT_ENRICHMENT_VERSION,
  type AiEnrichment,
  type SummaryStatus,
} from './ai-metadata.js';

export { createR2BodyLoader, type BodyLoader } from './r2-body.js';

export {
  ensureCollection,
  indexIssue,
  updateIssueEnrichment,
  removeIssue,
  bulkIndexIssues,
  type IndexerDeps,
  type IndexLogger,
  type IndexResult,
  type BulkIndexResult,
  type BulkIndexOptions,
} from './indexer.js';

export { createIssueIndexHook, type IssueIndexHookDeps } from './hook.js';
