/**
 * "Has this browser dismissed the beta banner?"
 *
 * Mirrors `home/guide-seen.ts` and `stacks/intro-seen.ts` — localStorage, and
 * **fails closed** when storage is blocked (private mode, hardened settings).
 * Failing closed hides the banner rather than re-showing it on every visit,
 * which is the right trade here because dismissing it costs nothing that can't
 * be reached another way: the beta chip in the chrome is permanent and not
 * dismissible, and "Send feedback" lives in both ⌘K and the account menu. The
 * banner is the prompt, not the only door.
 */
import { BETA_BANNER_DISMISS_KEY as KEY } from './beta';

export function hasDismissedBetaBanner(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return true;
  }
}

export function markBetaBannerDismissed(): void {
  try {
    localStorage.setItem(KEY, '1');
  } catch {
    // Nothing to persist; the chip and the feedback entries remain.
  }
}
