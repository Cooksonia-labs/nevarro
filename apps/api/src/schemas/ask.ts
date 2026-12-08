import { z } from 'zod';
import { ASK_MODE_NAMES } from '../services/ask/types.js';
import type { AskModeName, Citation } from '../services/ask/types.js';

/** Body for `POST /ask/conversations` — open a chat in one of the three modes. */
export const CreateAskConversationBody = z.object({
  mode: z.enum(ASK_MODE_NAMES as unknown as [AskModeName, ...AskModeName[]]),
  /** The issue a THIS_ISSUE chat is pinned to; ignored in other modes. */
  issueId: z.string().min(1).optional(),
});
export type CreateAskConversationBody = z.infer<typeof CreateAskConversationBody>;

/** Body for `POST /ask/conversations/:id/messages` — ask a question. */
export const PostAskMessageBody = z.object({
  content: z.string().trim().min(1, 'Message is required').max(2000),
});
export type PostAskMessageBody = z.infer<typeof PostAskMessageBody>;

/** A conversation summary row (list + create responses). */
export interface AskConversationSummary {
  id: string;
  mode: AskModeName;
  boundIssueId: string | null;
  title: string | null;
  createdAt: string;
  updatedAt: string;
}

/** One persisted turn. Assistant turns carry the citations the answer drew from. */
export interface AskMessageDto {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations: Citation[];
  createdAt: string;
}

export interface AskConversationDetail extends AskConversationSummary {
  messages: AskMessageDto[];
}
