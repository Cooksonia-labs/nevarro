import { useSyncExternalStore } from 'react';
import { getDelightPrefs, useDelightPrefs } from './prefs';

/**
 * Motion gating for delight (Task 4.13).
 *
 * Every delight animation funnels through `useMotionEnabled()` (React) or
 * `motionEnabledNow()` (imperative). Motion is allowed only when BOTH are
 * true:
 *
 *   1. the OS `prefers-reduced-motion` is *not* set to `reduce`, and
 *   2. the user hasn't flipped the in-app "Reduce motion & effects" switch.
 *
 * The OS setting is authoritative — the in-app switch can only ever quiet
 * things further, never re-enable motion the OS asked us to drop.
 */
const QUERY = '(prefers-reduced-motion: reduce)';

function prefersReducedMotionNow(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia(QUERY).matches;
}

function subscribeMedia(onChange: () => void): () => void {
  if (typeof window === 'undefined' || !window.matchMedia) return () => {};
  const mql = window.matchMedia(QUERY);
  mql.addEventListener('change', onChange);
  return () => mql.removeEventListener('change', onChange);
}

/** React hook: does the OS request reduced motion? Reactive to OS changes. */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribeMedia, prefersReducedMotionNow, () => false);
}

/** Imperative read: are delight animations currently allowed to play? */
export function motionEnabledNow(): boolean {
  return !prefersReducedMotionNow() && !getDelightPrefs().reduceEffects;
}

/** React hook: are delight animations allowed? Reactive to OS + in-app pref. */
export function useMotionEnabled(): boolean {
  const reducedByOs = usePrefersReducedMotion();
  const { reduceEffects } = useDelightPrefs();
  return !reducedByOs && !reduceEffects;
}
