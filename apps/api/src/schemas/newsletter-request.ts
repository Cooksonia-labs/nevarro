import { z } from 'zod';

/** Body for a user requesting a newsletter Nevarro doesn't yet carry. */
export const SubmitNewsletterRequestBody = z.object({
  query: z.string().trim().min(1, 'A newsletter name or URL is required').max(500),
  note: z.string().trim().max(2000).optional(),
});
export type SubmitNewsletterRequestBody = z.infer<typeof SubmitNewsletterRequestBody>;

/** Admin-side: flip the triage flag on a request. */
export const SetNewsletterRequestHandledBody = z.object({
  handled: z.boolean(),
});
export type SetNewsletterRequestHandledBody = z.infer<typeof SetNewsletterRequestHandledBody>;

/** One row in the admin newsletter-request queue. */
export interface NewsletterRequestItem {
  id: string;
  query: string;
  note: string | null;
  handled: boolean;
  createdAt: string;
  user: { id: string; email: string };
}

export interface ListNewsletterRequestsResponse {
  items: NewsletterRequestItem[];
}
