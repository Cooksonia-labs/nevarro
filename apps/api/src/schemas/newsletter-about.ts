import { z } from 'zod';

/**
 * Query for `GET /newsletters/about`. `domain` + `name` identify the
 * newsletter; the rest is grounding we already have on the discovery card
 * (catalog fields or a web snippet) and pass through so the model doesn't have
 * to guess what it already could be told.
 */
export const NewsletterAboutQuery = z.object({
  domain: z.string().min(1).max(255),
  name: z.string().min(1).max(200),
  description: z.string().max(2000).optional(),
  author: z.string().max(200).optional(),
  founded: z.string().max(20).optional(),
  category: z.string().max(100).optional(),
  region: z.string().max(100).optional(),
});
export type NewsletterAboutQuery = z.infer<typeof NewsletterAboutQuery>;
