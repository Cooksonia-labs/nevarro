/**
 * Redaction for values that may carry a capability token.
 *
 * A share link IS permission: possession of `/s/<token>` is the entire
 * authorization to read that edition. So any value that can contain one — a CSP
 * report's `document-uri`, a signup's landing path — must be rewritten before it
 * is logged or stored. `redactCapabilityTokens` used to live in
 * `routes/csp-report.ts`, which was its only caller; it is here now because a
 * service has no business importing a route module, and because a second caller
 * copying the regex is how the two drift apart.
 *
 * Note what this is NOT: `logger.ts`'s `scrubUrl` rewrites query-parameter
 * *values* and returns the path untouched, so it does not cover this at all.
 */

/**
 * Replace capability-token path segments, keeping the shape.
 *
 * `/s/[redacted]` still says a share page was involved, which is the whole
 * diagnostic value; the token is the only part that must not survive. Covers the
 * reader route, the stack share surface, and the `/shares/:token/*` API paths,
 * since any of the three can appear in a URL we are handed.
 *
 * Leaves the query string alone — a CSP report's params are diagnostic. Callers
 * that must not keep a query string strip it themselves; see
 * `redactLandingPath`.
 */
export function redactCapabilityTokens(value: string): string {
  if (!value) return value;
  return value
    .replace(/(\/s\/)[^/?#]+/g, '$1[redacted]')
    .replace(/(\/shares\/)[^/?#]+/g, '$1[redacted]')
    .replace(/(\/stack\/)[^/?#]+/g, '$1[redacted]');
}

/** Longest landing path we will store. Generous for any real route, bounded anyway. */
const MAX_LANDING_PATH = 512;

/**
 * Normalise a client-supplied landing path into something safe to store, or
 * `undefined` if it is not a path at all.
 *
 * The client already strips and redacts (`apps/web/src/lib/attribution.ts`), and
 * this runs anyway: a value that arrives over HTTP is a claim, not a guarantee.
 * Anyone can POST `/auth/register` by hand with a full share URL in the field.
 *
 * Three things happen, in this order, and the order matters:
 *
 *   1. Anything from the first `?` or `#` is dropped. Wholesale, not filtered —
 *      nothing we want lives in a landing query string (UTM arrives separately,
 *      in `metadata`), and a filter is only ever a list of the token shapes
 *      somebody thought of. Done FIRST so a token hidden behind a `?` cannot
 *      survive by sitting outside the segment regex.
 *   2. Token segments are redacted.
 *   3. The result is clamped.
 *
 * A value that does not begin with `/` is rejected rather than coerced. A real
 * landing path always starts with a slash, so a full URL or junk here means the
 * caller is not the client we wrote — and guessing at its intent would be how a
 * hostname ends up stored in a column named for a path.
 */
export function redactLandingPath(value: string): string | undefined {
  const pathOnly = value.split(/[?#]/)[0] ?? '';
  if (!pathOnly.startsWith('/')) return undefined;
  return redactCapabilityTokens(pathOnly).slice(0, MAX_LANDING_PATH) || undefined;
}
