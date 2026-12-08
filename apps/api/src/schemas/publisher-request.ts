import { z } from 'zod';

export const PUBLISHER_REQUEST_KINDS = ['CORRECTION', 'REMOVAL'] as const;
export type PublisherRequestKind = (typeof PUBLISHER_REQUEST_KINDS)[number];

/** Mirrors FEEDBACK_MESSAGE_MAX — the column is unbounded TEXT, so this is the real limit. */
export const PUBLISHER_MESSAGE_MAX = 2000;

/**
 * A publisher asking us to correct or remove their directory page.
 *
 * Unauthenticated on purpose: the person who needs this is a publisher who has
 * never heard of us and has just found a page about their business. Requiring
 * an account to object to being listed would make the opt-out theatre.
 *
 * `email` is required because a correction needs a reply and a removal needs to
 * be attributable — but it is never shown publicly and never used for anything
 * else. `publication` is the catalog slug the page linked from; it is validated
 * as a slug shape only, since the API deliberately does not carry the catalog.
 */
export const SubmitPublisherRequestBody = z.object({
  publication: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Not a publication slug'),
  kind: z.enum(PUBLISHER_REQUEST_KINDS),
  email: z.string().trim().email().max(320),
  message: z
    .string()
    .trim()
    .min(1, 'Tell us what is wrong')
    .max(PUBLISHER_MESSAGE_MAX, `Message must be ${PUBLISHER_MESSAGE_MAX} characters or fewer`),
});
export type SubmitPublisherRequestBody = z.infer<typeof SubmitPublisherRequestBody>;
