import { z } from 'zod';

export const ListRecommendationsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  // Set by the first-run onboarding surface. Lets the ranker know this is a
  // cold-start "get me started" ask rather than the returning-user feed; the
  // client also falls back to a seed-catalog list when this yields nothing.
  onboarding: z.coerce.boolean().optional().default(false),
});
export type ListRecommendationsQuery = z.infer<typeof ListRecommendationsQuery>;

export const FeedbackBody = z.object({
  senderId: z.string().min(1),
  signal: z.enum(['UP', 'DOWN']),
});
export type FeedbackBody = z.infer<typeof FeedbackBody>;

export const CreateEditorialPickBody = z.object({
  senderId: z.string().min(1),
  blurb: z.string().min(1).max(280),
  position: z.number().int().min(0).optional(),
  isActive: z.boolean().optional(),
});
export type CreateEditorialPickBody = z.infer<typeof CreateEditorialPickBody>;

export const UpdateEditorialPickBody = z.object({
  blurb: z.string().min(1).max(280).optional(),
  position: z.number().int().min(0).optional(),
  isActive: z.boolean().optional(),
});
export type UpdateEditorialPickBody = z.infer<typeof UpdateEditorialPickBody>;
