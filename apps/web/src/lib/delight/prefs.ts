import { useSyncExternalStore } from 'react';

/**
 * Delight preferences (Task 4.13).
 *
 * Two switches, both defaulting to the quiet end so a fresh account
 * never gets surprised:
 *
 * - `sound`         — interface sound ("tock" on send/save). **Opt-in**,
 *                     off by default. Even when on, sound stays silent
 *                     while the window is unfocused (see `sound.ts`).
 * - `reduceEffects` — a user-facing master switch that quiets the
 *                     non-essential motion + confetti. Independent of the
 *                     OS `prefers-reduced-motion` setting, which is always
 *                     honoured on top of this (see `motion.ts`).
 *
 * Persisted as a single JSON blob under one key so adding a third toggle
 * later doesn't strand orphan keys. Read it in React with
 * `useDelightPrefs()`; non-React callers (sound, favicon, confetti gating)
 * use `getDelightPrefs()` to sample the current value at action time.
 */
export interface DelightPrefs {
  sound: boolean;
  reduceEffects: boolean;
}

const DEFAULTS: DelightPrefs = { sound: false, reduceEffects: false };

const KEY = 'nevarro:delight:v1';
const CHANGE_EVENT = 'nevarro:delight-change';

function parse(raw: string | null): DelightPrefs {
  if (!raw) return DEFAULTS;
  try {
    const parsed = JSON.parse(raw) as Partial<DelightPrefs>;
    return {
      sound: typeof parsed.sound === 'boolean' ? parsed.sound : DEFAULTS.sound,
      reduceEffects:
        typeof parsed.reduceEffects === 'boolean' ? parsed.reduceEffects : DEFAULTS.reduceEffects,
    };
  } catch {
    return DEFAULTS;
  }
}

// Cache the parsed snapshot so `getSnapshot` returns a stable reference
// while the stored string is unchanged — required by useSyncExternalStore.
let cache: { raw: string | null; value: DelightPrefs } | null = null;

function getSnapshot(): DelightPrefs {
  if (typeof window === 'undefined') return DEFAULTS;
  const raw = window.localStorage.getItem(KEY);
  if (cache && cache.raw === raw) return cache.value;
  const value = parse(raw);
  cache = { raw, value };
  return value;
}

/** Non-React read of the current preferences (sampled at call time). */
export function getDelightPrefs(): DelightPrefs {
  return getSnapshot();
}

/** Merge a patch into the stored preferences and notify subscribers. */
export function setDelightPrefs(patch: Partial<DelightPrefs>): void {
  if (typeof window === 'undefined') return;
  const next = { ...getSnapshot(), ...patch };
  window.localStorage.setItem(KEY, JSON.stringify(next));
  // Same-tab listeners don't get the `storage` event, so fan out our own.
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/**
 * Mirror the master switch onto `<html data-reduce-effects>` so pure-CSS
 * flourishes (e.g. the logo hover wave) can honour it without a JS gate —
 * see the kill rule in apps/web/src/index.css.
 */
function reflectReduceEffects(): void {
  if (typeof document === 'undefined') return;
  document.documentElement.toggleAttribute('data-reduce-effects', getSnapshot().reduceEffects);
}
if (typeof window !== 'undefined') {
  reflectReduceEffects();
  window.addEventListener(CHANGE_EVENT, reflectReduceEffects);
  window.addEventListener('storage', reflectReduceEffects);
}

function subscribe(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

/** React hook: current delight preferences, reactive across tabs + same tab. */
export function useDelightPrefs(): DelightPrefs {
  return useSyncExternalStore(subscribe, getSnapshot, () => DEFAULTS);
}
