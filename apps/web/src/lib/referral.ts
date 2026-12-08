/**
 * Capture a referral code from a `/signup?ref=<code>` (or landing) URL and
 * persist it for the lifetime of the tab, so a signup a few clicks later still
 * credits the referrer. Stored in `sessionStorage` (per-tab) like UTM
 * attribution — it belongs to this visit, not forever.
 */

const REF_KEY = 'nevarro:ref';

/** Read the `ref` param off the current URL and stash it if present. */
export function captureRef() {
  const ref = new URLSearchParams(window.location.search).get('ref');
  if (ref) sessionStorage.setItem(REF_KEY, ref);
}

/** The stored referral code, or null if none was seen this visit. */
export function getStoredRef(): string | null {
  return sessionStorage.getItem(REF_KEY);
}
