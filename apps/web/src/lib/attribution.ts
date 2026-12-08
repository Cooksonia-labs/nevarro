/**
 * Capture where this visit started, so a signup a few clicks later can say
 * where the person came from.
 *
 * Sibling to `utm.ts` and `referral.ts` and stored the same way: `sessionStorage`,
 * per-tab, first-touch-wins. Attribution belongs to this visit, not forever.
 *
 * Two values, and both are deliberately narrower than what the browser offers:
 *
 *   landingPath   The PATH of the first page of the visit. No query string, ever
 *                 — see the redaction note below.
 *   referrerHost  The HOST of `document.referrer`, not the full URL. The host is
 *                 the entire signal (google.com vs t.co vs absent-means-direct);
 *                 the path is somebody else's page, which we have no business
 *                 storing.
 *
 * REDACTION IS NOT OPTIONAL HERE. A share link is a capability: possession of
 * `/s/<token>` IS permission to read that edition. Someone can land on one, then
 * sign up — so the landing path is a real route by which a live token reaches
 * our database. `apps/api/src/logger.ts`'s `scrubUrl` does NOT cover this: it
 * only rewrites query-param values and returns paths untouched. The regex below
 * is the same one used by `redactCapabilityTokens`
 * (apps/api/src/routes/csp-report.ts) and by the PostHog snippet in index.html —
 * three copies on purpose, because each runs somewhere the others cannot.
 *
 * The query string is dropped wholesale rather than filtered. Nothing we want
 * lives there (UTM is already captured by `utm.ts`, `ref` by `referral.ts`), and
 * a filter is a list of the token shapes someone thought of.
 */

const LANDING_KEY = 'nevarro:landing-path';
const REFERRER_KEY = 'nevarro:referrer-host';

/** Longest path we will store. Long enough for any real route, bounded anyway. */
const MAX_PATH = 512;

/**
 * Replace the token segment of a capability URL, keeping the shape.
 *
 * `/s/[redacted]` still says "this visit began on a share link", which is the
 * part worth knowing. The token is what must not survive.
 */
export function redactCapabilityPath(path: string): string {
  return path.replace(/\/(s|stack|shares)\/[^/?#]+/g, '/$1/[redacted]');
}

/** The host of a referrer URL, or `null` for direct, same-origin, or unparseable. */
export function referrerHostOf(referrer: string, selfOrigin: string): string | null {
  if (!referrer) return null;
  try {
    const url = new URL(referrer);
    // Same-origin means an internal navigation, not an acquisition source.
    if (url.origin === selfOrigin) return null;
    return url.hostname || null;
  } catch {
    // A malformed referrer is not worth a thrown error on a signup path.
    return null;
  }
}

/**
 * Record the landing path and referrer host, once per tab.
 *
 * First-touch: a later page never overwrites the first. That matches `utm.ts`,
 * and it is the semantics that answers "what brought them here", which is not
 * the same question as "what page were they on when they signed up".
 */
export function captureLanding() {
  try {
    if (!sessionStorage.getItem(LANDING_KEY)) {
      const path = redactCapabilityPath(window.location.pathname).slice(0, MAX_PATH);
      sessionStorage.setItem(LANDING_KEY, path);
    }
    if (!sessionStorage.getItem(REFERRER_KEY)) {
      const host = referrerHostOf(document.referrer, window.location.origin);
      // Only write a real host. An absent key reads as "direct", which is the
      // truth; an empty string would read as "we looked and found nothing",
      // which is the same thing but harder to query.
      if (host) sessionStorage.setItem(REFERRER_KEY, host);
    }
  } catch {
    // Storage can be blocked (Safari private mode, some embedded webviews).
    // Attribution is nice to have; a signup is not.
  }
}

/** What was captured this visit, omitting anything absent. */
export function getStoredLanding(): { landingPath?: string; referrerHost?: string } {
  try {
    const landingPath = sessionStorage.getItem(LANDING_KEY);
    const referrerHost = sessionStorage.getItem(REFERRER_KEY);
    return {
      ...(landingPath ? { landingPath } : {}),
      ...(referrerHost ? { referrerHost } : {}),
    };
  } catch {
    return {};
  }
}
