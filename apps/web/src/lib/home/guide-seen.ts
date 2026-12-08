/**
 * "Has this browser seen the app quick guide?" — the gate for the one-time
 * walkthrough that runs the first time someone lands on the reading Home.
 *
 * Mirrors `stacks/intro-seen.ts`: localStorage, and **fails closed** when
 * storage is blocked (private mode, hardened settings). Someone who can't
 * persist the flag would otherwise be handed the guide on every single visit,
 * which is far worse than never seeing it — the account menu and ⌘K both carry
 * a permanent "Quick guide" entry, so it's never unreachable.
 */
const KEY = 'nevarro:home:guide-seen';

export function hasSeenHomeGuide(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return true;
  }
}

export function markHomeGuideSeen(): void {
  try {
    localStorage.setItem(KEY, '1');
  } catch {
    // Nothing to persist; the replay entries still open it on demand.
  }
}
