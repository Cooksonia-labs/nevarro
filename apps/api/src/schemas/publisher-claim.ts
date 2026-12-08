import { z } from 'zod';

/**
 * Starting a claim.
 *
 * **There is no `publication` field, and that absence is the security design.**
 * A claim is over a domain; proving `attacker.com` grants authority over
 * `attacker.com`. If this body could name a publication, an attacker could point
 * one at a domain they genuinely control and hold a verified claim over somebody
 * else's page — and defending that would need the server to know which domain
 * belongs to which publication, which this API deliberately does not carry.
 *
 * Since the field does not exist, the attack has nowhere to be expressed.
 */
export const StartPublisherClaimBody = z.object({
  /**
   * A bare hostname. Not a URL: `https://evil.com@stratechery.com/` parses as
   * one domain and reads as another, so the shape is validated here and
   * normalised again in `normalizeDomain` before anything is stored.
   */
  domain: z.string().trim().min(3).max(253),
  /** Where the challenge and the outcome go. Never displayed publicly. */
  email: z.string().trim().email().max(320),
  method: z.enum(['DNS_TXT', 'EMAIL']),
});
export type StartPublisherClaimBody = z.infer<typeof StartPublisherClaimBody>;

/**
 * Asking us to check the record now.
 *
 * Carries only the token, which is the secret we issued. It is not a claim id
 * and not a domain: both of those are guessable or enumerable, and either would
 * let someone drive verification of a claim that is not theirs.
 */
export const CheckPublisherClaimBody = z.object({
  token: z.string().trim().min(16).max(128),
});
export type CheckPublisherClaimBody = z.infer<typeof CheckPublisherClaimBody>;
