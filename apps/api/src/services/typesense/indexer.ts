import type { PrismaClient } from '@prisma/client';
import type { Client } from 'typesense';
import { Errors } from 'typesense';
import { NEWSLETTER_ISSUES_COLLECTION, newsletterIssuesSchema } from './schema.js';
import type { NewsletterIssuesSchemaOptions } from './schema.js';
import {
  buildIssueDocument,
  enrichmentToFields,
  type NewsletterIssueDocument,
} from './document.js';
import type { AiEnrichment } from './ai-metadata.js';
import type { BodyLoader } from './r2-body.js';

/**
 * The Typesense indexing pipeline for `newsletter_issues`.
 *
 * All operations are **graceful**: they catch, log, and return a result rather
 * than throwing, so a Typesense outage degrades search but never breaks issue
 * creation or a bulk run. Documents are keyed by issue id and **upserted**, so
 * re-indexing the same issue updates in place — no duplicates.
 */

/** Minimal logger (pino's Logger satisfies it); optional everywhere. */
export interface IndexLogger {
  debug?(obj: unknown, msg?: string): void;
  info?(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
  error(obj: unknown, msg?: string): void;
}

export interface IndexerDeps {
  client: Client;
  prisma: PrismaClient;
  /** Fetches an edition's full body text (R2). Omitted → snippet-only docs. */
  loadBodyText?: BodyLoader;
  logger?: IndexLogger;
}

export interface IndexResult {
  ok: boolean;
  id: string;
  error?: string;
}

export interface BulkIndexResult {
  imported: number;
  failed: number;
  failedIds: string[];
}

const errMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

function issuesCollection(client: Client) {
  return client.collections<NewsletterIssueDocument>(NEWSLETTER_ISSUES_COLLECTION);
}

// --- 1. Create the collection if it doesn't exist --------------------------

/**
 * Create the `newsletter_issues` collection if absent. Idempotent: an existing
 * collection is left as-is (returns 'exists'). Safe to call on every boot.
 */
export async function ensureCollection(
  client: Client,
  opts: NewsletterIssuesSchemaOptions & { logger?: IndexLogger } = {},
): Promise<'created' | 'exists'> {
  try {
    await issuesCollection(client).retrieve();
    return 'exists';
  } catch (err) {
    if (!(err instanceof Errors.ObjectNotFound)) throw err;
  }
  try {
    await client.collections().create(newsletterIssuesSchema(opts));
    opts.logger?.info?.(
      { collection: NEWSLETTER_ISSUES_COLLECTION },
      'typesense: collection created',
    );
    return 'created';
  } catch (err) {
    // Lost a create race with another instance — that's fine, it exists now.
    if (err instanceof Errors.ObjectAlreadyExists) return 'exists';
    throw err;
  }
}

// --- 2 + 3. Add / update a document (upsert → dedupe) ----------------------

/**
 * Index one edition (add or update — an upsert keyed by issue id, so calling it
 * again just refreshes the document). Graceful: returns `{ ok: false }` with the
 * reason instead of throwing, and logs the error.
 */
export async function indexIssue(deps: IndexerDeps, issueId: string): Promise<IndexResult> {
  try {
    const issue = await deps.prisma.newsletterIssue.findUnique({
      where: { id: issueId },
      include: { sender: true },
    });
    if (!issue) {
      deps.logger?.warn?.({ issueId }, 'typesense: issue not found, skipping index');
      return { ok: false, id: issueId, error: 'issue not found' };
    }
    const bodyText = deps.loadBodyText ? await deps.loadBodyText(issue) : null;
    const doc = buildIssueDocument(issue, { bodyText });
    await issuesCollection(deps.client).documents().upsert(doc);
    return { ok: true, id: issueId };
  } catch (err) {
    deps.logger?.error({ err, issueId }, 'typesense: failed to index issue');
    return { ok: false, id: issueId, error: errMessage(err) };
  }
}

// --- 3b. Attach AI enrichment (partial update) -----------------------------

/**
 * Attach AI enrichment (summary / topics / entities / embedding / scores) to an
 * already-indexed edition via a **partial** Typesense update — no Postgres read,
 * no R2 body fetch, no full-document rebuild. This is the seam for the async AI
 * pipeline: `indexIssue` puts the text in fast on creation; an enrichment worker
 * calls this later with whatever it has computed (fields can be filled
 * incrementally). Graceful + logged like the rest — a document that hasn't been
 * indexed yet is reported, never thrown.
 */
export async function updateIssueEnrichment(
  deps: Pick<IndexerDeps, 'client' | 'logger'>,
  issueId: string,
  enrichment: AiEnrichment,
): Promise<IndexResult> {
  try {
    await issuesCollection(deps.client).documents(issueId).update(enrichmentToFields(enrichment));
    return { ok: true, id: issueId };
  } catch (err) {
    if (err instanceof Errors.ObjectNotFound) {
      deps.logger?.warn?.({ issueId }, 'typesense: enrich skipped, issue not indexed yet');
      return { ok: false, id: issueId, error: 'document not found' };
    }
    deps.logger?.error({ err, issueId }, 'typesense: failed to enrich issue');
    return { ok: false, id: issueId, error: errMessage(err) };
  }
}

// --- 4. Remove a deleted edition -------------------------------------------

/**
 * Remove an edition's document. A missing document is treated as success
 * (already gone). Graceful + logged like the rest.
 */
export async function removeIssue(
  deps: Pick<IndexerDeps, 'client' | 'logger'>,
  issueId: string,
): Promise<IndexResult> {
  try {
    await issuesCollection(deps.client).documents(issueId).delete();
    return { ok: true, id: issueId };
  } catch (err) {
    if (err instanceof Errors.ObjectNotFound) return { ok: true, id: issueId };
    deps.logger?.error({ err, issueId }, 'typesense: failed to remove issue');
    return { ok: false, id: issueId, error: errMessage(err) };
  }
}

// --- 5. Bulk import existing data ------------------------------------------

export interface BulkIndexOptions {
  /** Documents per import request. */
  batchSize?: number;
  /** Concurrent R2 body fetches while building a batch. */
  bodyConcurrency?: number;
  /** Extra attempts for documents Typesense rejects (per batch). */
  retries?: number;
  /** Delay (ms) before a retry attempt. */
  retryDelayMs?: number;
}

/**
 * Index every existing edition in id order, paging with a cursor so memory stays
 * flat over a large table. Each batch is imported with `action: 'upsert'` (no
 * duplicates on re-runs) and failed documents are retried; whatever still fails
 * is reported in `failedIds` rather than aborting the run.
 */
export async function bulkIndexIssues(
  deps: IndexerDeps,
  opts: BulkIndexOptions = {},
): Promise<BulkIndexResult> {
  const batchSize = opts.batchSize ?? 100;
  const bodyConcurrency = opts.bodyConcurrency ?? 8;

  let cursor: string | undefined;
  let imported = 0;
  const failedIds: string[] = [];

  for (;;) {
    const issues = await deps.prisma.newsletterIssue.findMany({
      include: { sender: true },
      orderBy: { id: 'asc' },
      take: batchSize,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    });
    if (issues.length === 0) break;

    const docs = await mapWithConcurrency(issues, bodyConcurrency, async (issue) => {
      const bodyText = deps.loadBodyText ? await deps.loadBodyText(issue) : null;
      return buildIssueDocument(issue, { bodyText });
    });

    const result = await importWithRetry(deps, docs, opts);
    imported += result.imported;
    failedIds.push(...result.failedIds);

    cursor = issues[issues.length - 1]!.id;
    if (issues.length < batchSize) break;
  }

  if (failedIds.length > 0) {
    deps.logger?.warn?.({ failed: failedIds.length }, 'typesense: bulk index left failed docs');
  }
  return { imported, failed: failedIds.length, failedIds };
}

/**
 * Import a batch, retrying the documents Typesense rejects. Correlates responses
 * to inputs by index (the import response preserves order), so we know exactly
 * which documents to resend. A whole-request failure (network) retries the batch.
 */
async function importWithRetry(
  deps: IndexerDeps,
  docs: NewsletterIssueDocument[],
  opts: BulkIndexOptions,
): Promise<BulkIndexResult> {
  const retries = opts.retries ?? 2;
  const retryDelayMs = opts.retryDelayMs ?? 250;

  let pending = docs;
  let imported = 0;

  for (let attempt = 0; attempt <= retries && pending.length > 0; attempt++) {
    if (attempt > 0 && retryDelayMs > 0) await delay(retryDelayMs);

    let responses;
    try {
      responses = await issuesCollection(deps.client)
        .documents()
        .import(pending, { action: 'upsert' });
    } catch (err) {
      // The whole request failed (e.g. network). Retry the batch, or give up.
      deps.logger?.error({ err, attempt, count: pending.length }, 'typesense: bulk import failed');
      if (attempt >= retries) {
        return { imported, failed: pending.length, failedIds: pending.map((d) => d.id) };
      }
      continue;
    }

    const stillFailing: NewsletterIssueDocument[] = [];
    responses.forEach((res, i) => {
      if (res.success) {
        imported++;
      } else {
        stillFailing.push(pending[i]!);
        deps.logger?.warn?.(
          { id: pending[i]!.id, error: res.error, attempt },
          'typesense: document import rejected',
        );
      }
    });
    pending = stillFailing;
  }

  return { imported, failed: pending.length, failedIds: pending.map((d) => d.id) };
}

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Map with a bounded number of in-flight promises (keeps R2 fetches sane). */
async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  });
  await Promise.all(workers);
  return out;
}
