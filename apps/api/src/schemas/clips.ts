import { z } from 'zod';

export const CreateClipBody = z.object({
  url: z.string().url().max(2048),
  title: z.string().min(1).max(512),
  html: z.string().min(1).max(2_000_000),
  snippet: z.string().max(500).optional(),
  author: z.string().min(1).max(256).optional(),
  publishedAt: z.string().datetime().optional(),
  readTimeSeconds: z
    .number()
    .int()
    .min(0)
    .max(60 * 60 * 4)
    .optional(),
});
export type CreateClipBody = z.infer<typeof CreateClipBody>;

export const CreateClipByUrlBody = z.object({
  url: z.string().url().max(2048),
});
export type CreateClipByUrlBody = z.infer<typeof CreateClipByUrlBody>;

export interface CreateClipResponse {
  id: string;
  url: string;
  title: string;
  receivedAt: string;
}
