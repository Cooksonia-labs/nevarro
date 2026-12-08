import DOMPurify from 'isomorphic-dompurify';
import type { NewsletterIssue, NewsletterSender } from '@prisma/client';
import { CURRENT_ENRICHMENT_VERSION, type AiEnrichment } from './ai-metadata.js';

/**
 * Builds the Typesense document for one newsletter edition. Pure: the caller
 * supplies the already-fetched body text (it lives in R2, not Postgres — see
 * `r2-body.ts`), so this stays testable without I/O.
 */

/** Cap indexed body text so a huge edition doesn't bloat the index. */
export const MAX_BODY_CHARS = 12_000;

/** An issue joined with its sender — the input the builder needs. */
export type IssueWithSender = NewsletterIssue & { sender: NewsletterSender };

/** The shape stored in the `newsletter_issues` collection. */
export interface NewsletterIssueDocument {
  id: string;
  kind: string;
  subject: string;
  snippet?: string;
  body?: string;
  sender_name: string;
  author?: string;
  sender_id: string;
  sender_domain?: string;
  category?: string;
  owner_user_id?: string;
  discoverable: boolean;
  source_url?: string;
  html_storage_key?: string;
  published_at?: number;
  received_at: number;
  created_at: number;
  read_time_seconds?: number;
  sender_rank?: number;

  // AI / semantic metadata (see ai-metadata.ts). `topics`/`entities` and the
  // two scores are always present (defaulted) so facet + sort are well-defined
  // on every document; the rest appear only once an enrichment pass fills them.
  topics: string[];
  entities: string[];
  importance_score: number;
  engagement_score: number;
  ai_summary?: string;
  summary_status?: string;
  ai_model?: string;
  language?: string;
  ai_generated_at?: number;
  enrichment_version?: number;
  /** Externally-computed embedding; only kNN-searchable if the collection was
   *  built with `embedDimensions` (see schema.ts). */
  embedding?: number[];
}

/**
 * Map an `AiEnrichment` to the snake_case document fields it sets. Shared by the
 * builder (`buildIssueDocument`) and the partial-update path
 * (`updateIssueEnrichment`), so both stamp fields identically. Only keys present
 * on the enrichment are emitted; applying it always stamps `enrichment_version`.
 */
export function enrichmentToFields(e: AiEnrichment): Partial<NewsletterIssueDocument> {
  const f: Partial<NewsletterIssueDocument> = { enrichment_version: CURRENT_ENRICHMENT_VERSION };
  if (e.topics) f.topics = e.topics;
  if (e.entities) f.entities = e.entities;
  if (e.summary != null) f.ai_summary = e.summary;
  if (e.summaryStatus) f.summary_status = e.summaryStatus;
  if (e.model) f.ai_model = e.model;
  if (e.language) f.language = e.language;
  if (e.embedding) f.embedding = e.embedding;
  if (e.importanceScore != null) f.importance_score = e.importanceScore;
  if (e.engagementScore != null) f.engagement_score = e.engagementScore;
  if (e.generatedAt != null) f.ai_generated_at = e.generatedAt;
  return f;
}

/** Strip HTML to plain text (DOMPurify with no allowed tags), collapse
 * whitespace, and truncate. Returns '' for empty/whitespace-only input. */
export function htmlToText(html: string, maxChars = MAX_BODY_CHARS): string {
  const stripped = DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [],
    ALLOWED_ATTR: [],
    KEEP_CONTENT: true,
  });
  const collapsed = stripped.replace(/\s+/g, ' ').trim();
  return collapsed.length > maxChars ? collapsed.slice(0, maxChars) : collapsed;
}

/** Synthetic internal senders (web-clips, welcome) aren't real newsletters and
 * must never surface in cross-user discovery. */
function isSyntheticSender(sender: NewsletterSender): boolean {
  return sender.domain.endsWith('flimsi.local');
}

/**
 * Who, if anyone, owns this edition exclusively.
 *
 * Two sources. Web-clip senders encode the owner in the address
 * (`web-clips+<userId>@web-clips.flimsi.local`). And an edition the publisher
 * addressed to one reader through their per-source alias carries
 * `deliveredToUserId` — the copy has their name, referral code and unique
 * List-Unsubscribe link in it, so it is theirs, not the publication's audience's.
 * Both must be scoped to their owner in search. F-1 in SECURITY-REVIEW.md.
 */
export function deriveOwnerUserId(issue: IssueWithSender): string | undefined {
  if (issue.deliveredToUserId) return issue.deliveredToUserId;
  if (issue.kind === 'WEB_CLIP') {
    const match = issue.sender.fromEmail.match(/^web-clips\+([^@]+)@/);
    if (match) return match[1];
  }
  return undefined;
}

const toUnixSeconds = (date: Date): number => Math.floor(date.getTime() / 1000);

export interface BuildDocumentOptions {
  /** Full body text (already fetched from R2 + stripped). Omitted → snippet only. */
  bodyText?: string | null;
  /** Owner for per-user kinds; defaults to `deriveOwnerUserId(issue)`. */
  ownerUserId?: string | null;
  /**
   * Precomputed AI metadata to fold in at index time. Usually absent — editions
   * are indexed first (fast) and enriched later via `updateIssueEnrichment` —
   * but a bulk re-index that already has enrichment on hand can pass it here.
   */
  enrichment?: AiEnrichment;
}

export function buildIssueDocument(
  issue: IssueWithSender,
  opts: BuildDocumentOptions = {},
): NewsletterIssueDocument {
  const sender = issue.sender;
  const ownerUserId = opts.ownerUserId ?? deriveOwnerUserId(issue);
  const body = opts.bodyText ? htmlToText(opts.bodyText) : undefined;

  const doc: NewsletterIssueDocument = {
    id: issue.id,
    kind: issue.kind,
    subject: issue.subject,
    sender_name: sender.fromName,
    sender_id: issue.senderId,
    // A personalized copy is never open-discovery material: it is one reader's,
    // and `discoverable:=true` is the filter every cross-user search falls back
    // to when no user scope applies.
    //
    // A muted variant is excluded here rather than by a new Typesense filter,
    // because `discoverable:=true` is already the predicate every cross-user
    // search path applies — `web_search.py`, `ask/retrieval.ts` and
    // `stack-review/corpus.ts` all carry it, and a second field would have to be
    // added to each of them separately. Both callers of `buildIssueDocument`
    // load the row with `include`, not `select`, so the flag is really present:
    // a `select` that omitted it would make this read `undefined` and silently
    // index every muted edition as discoverable.
    discoverable:
      issue.kind === 'NEWSLETTER' &&
      !isSyntheticSender(sender) &&
      !issue.deliveredToUserId &&
      !issue.mutedVariant,
    received_at: toUnixSeconds(issue.receivedAt),
    created_at: toUnixSeconds(issue.createdAt),
    // issueCount is a light authority/popularity proxy for ranking tiebreaks.
    sender_rank: sender.issueCount,
    // AI metadata defaults — an unenriched edition still has well-defined
    // facets + sort keys. Overwritten below when `enrichment` is supplied.
    topics: [],
    entities: [],
    importance_score: 0,
    engagement_score: 0,
  };

  // Only set optional fields when present — Typesense rejects null on optionals.
  if (issue.snippet) doc.snippet = issue.snippet;
  if (body) doc.body = body;
  if (issue.author) doc.author = issue.author;
  if (sender.domain) doc.sender_domain = sender.domain;
  if (sender.category) doc.category = sender.category;
  if (ownerUserId) doc.owner_user_id = ownerUserId;
  if (issue.sourceUrl) doc.source_url = issue.sourceUrl;
  if (issue.htmlStorageKey) doc.html_storage_key = issue.htmlStorageKey;
  if (issue.publishedAt) doc.published_at = toUnixSeconds(issue.publishedAt);
  if (issue.readTimeSeconds != null) doc.read_time_seconds = issue.readTimeSeconds;

  if (opts.enrichment) Object.assign(doc, enrichmentToFields(opts.enrichment));

  return doc;
}
