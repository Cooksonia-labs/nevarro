import { z } from 'zod';
import type { IssueListItem } from './issues.js';

export const InboxPickFeedbackBody = z.object({
  issueId: z.string().min(1),
  verdict: z.enum(['up', 'down', 'dismiss']),
});
export type InboxPickFeedbackBody = z.infer<typeof InboxPickFeedbackBody>;

export interface InboxTopPick {
  issueId: string;
  subject: string;
  reason: string;
  score: number;
  sender: { id: string; fromName: string; domain: string };
}

/** `null` when there's no confident pick (empty inbox or cold start). */
export type InboxTopPickResponse = InboxTopPick | null;

/** Query for the browsable Suggestions list. */
export const InboxSuggestionsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(50).optional(),
});
export type InboxSuggestionsQuery = z.infer<typeof InboxSuggestionsQuery>;

/**
 * One row in the inbox "Suggestions" tab: a full inbox issue (so it renders with
 * the same row as the list) plus the taste model's per-issue "why".
 */
export type InboxSuggestion = IssueListItem & { reason: string };
