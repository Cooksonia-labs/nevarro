import { z } from 'zod';

export const FEEDBACK_CATEGORIES = ['IDEA', 'BUG', 'OTHER'] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

export const FEEDBACK_STATUSES = ['RECEIVED', 'PLANNED', 'SHIPPED', 'DECLINED'] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

/**
 * Max length of a feedback submission, counted **after trimming** so it matches
 * the character count the composer shows.
 *
 * This is the authoritative limit: the column is an unbounded `TEXT`, so nothing
 * below this schema constrains length. The client mirrors the number for a live
 * counter, but a direct POST is held to it here.
 */
export const FEEDBACK_MESSAGE_MAX = 2000;

/** Max length of an admin's private note, mirroring the submission cap. */
export const FEEDBACK_REPLY_MAX = FEEDBACK_MESSAGE_MAX;

/** Body for a user submitting product feedback from the in-app dialog. */
export const SubmitFeedbackBody = z.object({
  category: z.enum(FEEDBACK_CATEGORIES),
  message: z
    .string()
    .trim()
    .min(1, 'Message is required')
    .max(FEEDBACK_MESSAGE_MAX, `Feedback must be ${FEEDBACK_MESSAGE_MAX} characters or fewer`),
});
export type SubmitFeedbackBody = z.infer<typeof SubmitFeedbackBody>;

/**
 * Admin-side triage. Every field is optional so the admin list can flip
 * `handled` without touching the others. All three are **private** — none of
 * them is readable by the submitter, who has no feedback-tracking surface.
 * `reply: null` clears a note and its timestamp together.
 */
export const UpdateFeedbackBody = z
  .object({
    handled: z.boolean().optional(),
    status: z.enum(FEEDBACK_STATUSES).optional(),
    reply: z.string().trim().max(FEEDBACK_REPLY_MAX).nullable().optional(),
  })
  .refine((v) => v.handled !== undefined || v.status !== undefined || v.reply !== undefined, {
    message: 'Provide at least one of handled, status or reply',
  });
export type UpdateFeedbackBody = z.infer<typeof UpdateFeedbackBody>;

/** One row in the admin feedback review list. */
export interface FeedbackItem {
  id: string;
  category: FeedbackCategory;
  message: string;
  handled: boolean;
  status: FeedbackStatus;
  reply: string | null;
  repliedAt: string | null;
  createdAt: string;
  user: { id: string; email: string };
}

export interface ListFeedbackResponse {
  items: FeedbackItem[];
}
