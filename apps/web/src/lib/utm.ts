/**
 * Capture UTM attribution params from the landing URL and persist them for the
 * lifetime of the tab, so a signup or waitlist submission a few clicks later can
 * still report where the visitor came from. Stored in `sessionStorage` (per-tab,
 * cleared when the tab closes) rather than `localStorage` — attribution belongs
 * to this visit, not forever.
 */

const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'] as const;

/** Read UTM params off the current URL and stash any that are present. */
export function captureUtm() {
  const params = new URLSearchParams(window.location.search);
  UTM_KEYS.forEach((key) => {
    const val = params.get(key);
    if (val) sessionStorage.setItem(key, val);
  });
}

/** The stored UTM params, omitting any that were never seen. */
export function getStoredUtm(): Record<string, string> {
  return Object.fromEntries(
    UTM_KEYS.map((k) => [k, sessionStorage.getItem(k) ?? '']).filter(([, v]) => v),
  );
}
