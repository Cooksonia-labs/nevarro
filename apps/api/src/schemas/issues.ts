import { z } from 'zod';
import { UserIssueEventType } from '@prisma/client';

export const ISSUE_FILTERS = [
  'inbox',
  'unread',
  'today',
  'saved',
  'snoozed',
  'archived',
  'all',
] as const;
export type IssueFilter = (typeof ISSUE_FILTERS)[number];

export const ISSUE_SORTS = ['newest', 'oldest'] as const;
export type IssueSort = (typeof ISSUE_SORTS)[number];

export const ListIssuesQuery = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  folder: z.string().min(1).max(64).optional(),
  tag: z.string().min(1).max(64).optional(),
  search: z.string().min(1).max(200).optional(),
  filter: z.enum(ISSUE_FILTERS).default('inbox'),
  /** Restrict to a single newsletter category (e.g. "tech"). */
  category: z.string().min(1).max(64).optional(),
  /** Newest-first (default) or oldest-first. */
  sort: z.enum(ISSUE_SORTS).default('newest'),
  /** Restrict to a single sender ("from this sender" inbox filter). */
  senderId: z.string().min(1).max(64).optional(),
});
export type ListIssuesQuery = z.infer<typeof ListIssuesQuery>;

/**
 * The Recently saved rail is a fixed-depth strip, not a paginated list — there
 * is no cursor, and the cap is bounded well below the list endpoint's 200
 * because a rail nobody can reach the end of is a scroll trap, not a shelf.
 */
export const RecentlySavedQuery = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(12),
});
export type RecentlySavedQuery = z.infer<typeof RecentlySavedQuery>;

/** Per-folder counts for the inbox tabs. */
export interface IssueCounts {
  inbox: number;
  saved: number;
  snoozed: number;
  archived: number;
  all: number;
  /** Unread issues within the inbox view. */
  unread: number;
}

const MUTATING_EVENT_TYPES = [
  UserIssueEventType.SAVED,
  UserIssueEventType.SNOOZED,
  UserIssueEventType.ARCHIVED,
  UserIssueEventType.UNSUBSCRIBED,
  UserIssueEventType.OPENED,
  UserIssueEventType.READ,
] as const;

export const CreateIssueEventBody = z.object({
  type: z.enum(MUTATING_EVENT_TYPES),
  readingSeconds: z
    .number()
    .int()
    .min(0)
    .max(60 * 60 * 24)
    .optional(),
});
export type CreateIssueEventBody = z.infer<typeof CreateIssueEventBody>;

export type IssueState = 'unread' | 'read' | 'saved' | 'snoozed' | 'archived' | 'unsubscribed';
export type IssueKind = 'newsletter' | 'web_clip' | 'shared';

/**
 * How much of the edition we hold. Mirrors the `IssueBodyState` Prisma enum and
 * the identically-named type in `@nevarro/api-client`.
 *
 * Yes, that is a third copy of one contract. `IssueListItem` is already
 * duplicated between this file and the shared client package, and unifying them
 * is a wider refactor than this change should carry — but adding a field to one
 * and not the other is exactly how they drift, so both move together.
 */
export type IssueBodyState = 'FEED_FULL' | 'PENDING' | 'HYDRATED' | 'EXCERPT_ONLY';

export interface IssueListItem {
  id: string;
  subject: string;
  snippet: string | null;
  receivedAt: string;
  state: IssueState;
  kind: IssueKind;
  sourceUrl: string | null;
  author: string | null;
  publishedAt: string | null;
  folder: string | null;
  tags: string[];
  costCents: number | null;
  costPerRead: number | null;
  readTimeSeconds: number | null;
  /** Gates whether any surface may render `readTimeSeconds`. */
  bodyState: IssueBodyState;
  sender: {
    id: string;
    fromName: string;
    fromEmail: string;
    domain: string;
    category: string | null;
  };
}

/**
 * A saved edition plus **when it was saved** — the one thing `IssueListItem`
 * cannot express, since it carries `receivedAt` only. The Recently saved rail
 * shows arrival-independent recency, so it needs this.
 */
export interface RecentlySavedItem extends IssueListItem {
  /** ISO timestamp of the newest `SAVED` event for this edition. */
  savedAt: string;
  /**
   * Whether this edition is already in the reader's library. Sent so the rail's
   * Keep control can render its real state rather than offering to file
   * something that is already filed.
   */
  kept: boolean;
}

export interface RecentlySavedResponse {
  items: RecentlySavedItem[];
}

/**
 * An edition the reader deliberately **kept**, plus when they filed it.
 *
 * A distinct type from `RecentlySavedItem` even though the shapes match: one
 * carries the timestamp of a transient `SAVED` event, the other of a durable
 * `LibraryItem` row. Collapsing them would invite reading `savedAt` off a kept
 * edition and getting an answer to a different question.
 */
export interface KeptIssueItem extends IssueListItem {
  /** ISO timestamp of when the edition was filed to the library. */
  keptAt: string;
}

export interface LibraryListResponse {
  items: KeptIssueItem[];
}

export const LibraryListQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type LibraryListQuery = z.infer<typeof LibraryListQuery>;

export interface ListIssuesResponse {
  items: IssueListItem[];
  nextCursor: string | null;
}

export interface IssueDetail extends IssueListItem {
  htmlUrl: string;
  htmlUrlExpiresAt: string;
  /** For kind=shared: the personal note the sharer attached, if any. */
  sharedNote?: string | null;
  share: {
    token: string;
    url: string;
    viewCount: number;
    expiresAt: string;
  } | null;
}
