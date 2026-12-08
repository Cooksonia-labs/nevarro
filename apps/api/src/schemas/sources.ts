import { z } from 'zod';

/**
 * Request schemas for the source registry (`/sources`).
 *
 * Every URL here is eventually handed to a server-side fetch (feed discovery),
 * so shape is validated at the boundary and the SSRF guard
 * (`services/url-guard.ts` `isPublicHttpsUrl`) still runs before any request —
 * one is a typo check, the other is the security control. Neither substitutes
 * for the other.
 */

/** Bare registrable host — `normalizeDomain` strips scheme/path before this runs. */
export const SourceDomain = z
  .string()
  .trim()
  .min(3)
  .max(253)
  .regex(/^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$/, 'Must be a bare domain');

export const SourcePlatform = z.enum([
  'substack',
  'ghost',
  'beehiiv',
  'convertkit',
  'buttondown',
  'mailchimp',
  'other',
]);
export type SourcePlatform = z.infer<typeof SourcePlatform>;

/**
 * Querystring booleans are parsed explicitly, never with `z.coerce.boolean()` —
 * that coerces the *string* `"false"` to `true`, so an opt-out reads as an
 * opt-in. Absent stays absent so the default is decided at the call site.
 */
const QueryFlag = z
  .enum(['0', '1', 'true', 'false'])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === '1' || v === 'true'));

export const ListSourcesQuery = z.object({
  q: z.string().trim().max(128).optional(),
  category: z.string().trim().max(64).optional(),
  cursor: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
  /** Drop publications the caller already follows. Off unless asked for. */
  excludeSubscribed: QueryFlag,
});
export type ListSourcesQuery = z.infer<typeof ListSourcesQuery>;

/**
 * The catalog facts a client passes through when registering a source it found
 * in discovery. Mirrors `MaterializeSubscriptionBody`, which the subscribe route
 * layers on top of in the next phase.
 */
export const SourceInput = z.object({
  domain: SourceDomain,
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).optional(),
  category: z.string().trim().max(64).optional(),
  website: z.string().url().max(2048).optional(),
  signupUrl: z.string().url().max(2048).optional(),
  rssUrl: z.string().url().max(2048).optional(),
  platform: SourcePlatform.optional(),
});
export type SourceInput = z.infer<typeof SourceInput>;

/**
 * Body for `POST /sources/:id/subscribe`. Every field is optional: the source is
 * already in the registry, so this only carries catalog facts the client may
 * know that we don't yet (a description scraped from a web result, the paid plan
 * the user picked). `upsertSource` merges rather than overwrites.
 */
export const SubscribeToSourceBody = z
  .object({
    description: z.string().trim().max(2000).optional(),
    category: z.string().trim().max(64).optional(),
    website: z.string().url().max(2048).optional(),
    signupUrl: z.string().url().max(2048).optional(),
    rssUrl: z.string().url().max(2048).optional(),
    platform: SourcePlatform.optional(),
    costCents: z.number().int().min(0).max(1_000_000).optional(),
  })
  .default({});
export type SubscribeToSourceBody = z.infer<typeof SubscribeToSourceBody>;

/**
 * Body for `POST /sources/:id/verification-ack` — the modal's "Continue".
 * `acknowledged` must be literally true so an empty body can't silently count as
 * a handoff.
 */
export const VerificationAckBody = z.object({
  acknowledged: z.literal(true),
  reason: z
    .enum([
      'captcha',
      'email_confirmation',
      'publisher_restriction',
      'no_public_signup',
      'provider_error',
    ])
    .optional(),
});
export type VerificationAckBody = z.infer<typeof VerificationAckBody>;
