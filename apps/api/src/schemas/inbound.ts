import { z } from 'zod';

export const PostmarkInboundPayload = z
  .object({
    MessageID: z.string().min(1),
    From: z.string().min(1),
    To: z.string().min(1).optional(),
    Subject: z.string().optional(),
    Date: z.string().optional(),
    TextBody: z.string().optional(),
    HtmlBody: z.string().optional(),
  })
  .passthrough();

export type PostmarkInboundPayload = z.infer<typeof PostmarkInboundPayload>;
