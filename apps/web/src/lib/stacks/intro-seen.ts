/**
 * "Has this browser seen the Stacks walkthrough?" — the gate for the one-time
 * demo that runs the first time someone opens the Stacks space.
 *
 * Mirrors `referral-prompt.ts`: localStorage, and **fails closed** when storage
 * is blocked (private mode, hardened settings). A reader who can't persist the
 * flag would otherwise get the walkthrough on every single visit, which is far
 * worse than never seeing it — the Stacks space also carries a permanent
 * "How stacks work" button, so the demo is never unreachable.
 */
const KEY = 'nevarro:stacks:intro-seen';

export function hasSeenStacksIntro(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return true;
  }
}

export function markStacksIntroSeen(): void {
  try {
    localStorage.setItem(KEY, '1');
  } catch {
    // Nothing to persist; the replay button still opens the demo on demand.
  }
}
