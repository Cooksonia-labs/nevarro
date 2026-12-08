import { z } from 'zod';

export const ListAlternativesQuery = z.object({
  fromSenderId: z.string().min(1),
  limit: z.coerce.number().int().min(1).max(10).optional(),
});
export type ListAlternativesQuery = z.infer<typeof ListAlternativesQuery>;

export const SwapAlternativeBody = z.object({
  fromSenderId: z.string().min(1),
  toSenderId: z.string().min(1),
});
export type SwapAlternativeBody = z.infer<typeof SwapAlternativeBody>;

export const AlternativeOutcomeBody = z.object({
  fromSenderId: z.string().min(1),
  outcome: z.enum(['DISMISSED', 'UNSUBSCRIBED']),
});
export type AlternativeOutcomeBody = z.infer<typeof AlternativeOutcomeBody>;
