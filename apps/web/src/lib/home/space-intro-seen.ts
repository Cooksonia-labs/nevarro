import type { SpaceId } from '../../components/home/spaces';

/**
 * "Has this browser seen the demo for this space?" — the gate for the one-time
 * walkthrough that runs the first time someone opens a space from the rail.
 *
 * Mirrors `lib/stacks/intro-seen.ts` and `lib/home/guide-seen.ts`: localStorage,
 * one key per space, and **fails closed** when storage is blocked (private mode,
 * hardened settings). A reader who can't persist the flag would otherwise get a
 * modal on every single visit to every space, which is far worse than never
 * seeing it — each space also carries a permanent "How this works" button, so
 * the demo is never unreachable.
 *
 * Stacks is deliberately **not** rekeyed onto this scheme. It shipped first and
 * owns `nevarro:stacks:intro-seen`; moving it here would re-show its walkthrough
 * to every existing reader who has already dismissed it.
 */
function keyFor(id: SpaceId): string {
  return `nevarro:space:${id}:intro-seen`;
}

export function hasSeenSpaceIntro(id: SpaceId): boolean {
  try {
    return localStorage.getItem(keyFor(id)) === '1';
  } catch {
    return true;
  }
}

export function markSpaceIntroSeen(id: SpaceId): void {
  try {
    localStorage.setItem(keyFor(id), '1');
  } catch {
    // Nothing to persist; the replay button still opens the demo on demand.
  }
}
