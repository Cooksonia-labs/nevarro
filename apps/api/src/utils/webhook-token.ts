import { createHash, timingSafeEqual } from 'node:crypto';

/** Header Postmark sends the configured webhook auth token in. */
export const POSTMARK_WEBHOOK_TOKEN_HEADER = 'x-postmark-webhook-token';

/**
 * Constant-time secret comparison. Both sides are SHA-256'd first so the
 * comparison length never leaks the secret length, then compared with
 * `timingSafeEqual`.
 */
export function safeCompareSecret(provided: string, expected: string): boolean {
  const providedHash = createHash('sha256').update(provided).digest();
  const expectedHash = createHash('sha256').update(expected).digest();
  return timingSafeEqual(providedHash, expectedHash);
}
