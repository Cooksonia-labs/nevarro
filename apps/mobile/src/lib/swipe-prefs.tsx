import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import * as SecureStore from 'expo-secure-store';

/** The issue mutations a swipe gesture can be bound to. */
export type SwipeActionKind = 'ARCHIVED' | 'SAVED' | 'SNOOZED';

export interface SwipePrefs {
  /** Action revealed by dragging a row to the right (finger moves →). */
  rightSwipe: SwipeActionKind;
  /** Action revealed by dragging a row to the left (finger moves ←). */
  leftSwipe: SwipeActionKind;
}

export const DEFAULT_SWIPE_PREFS: SwipePrefs = { rightSwipe: 'ARCHIVED', leftSwipe: 'SAVED' };

const STORE_KEY = 'nevarro_swipe_prefs_v1';

function isAction(value: unknown): value is SwipeActionKind {
  return value === 'ARCHIVED' || value === 'SAVED' || value === 'SNOOZED';
}

function parse(raw: string | null): SwipePrefs {
  if (!raw) return DEFAULT_SWIPE_PREFS;
  try {
    const obj = JSON.parse(raw) as Partial<SwipePrefs>;
    return {
      rightSwipe: isAction(obj.rightSwipe) ? obj.rightSwipe : DEFAULT_SWIPE_PREFS.rightSwipe,
      leftSwipe: isAction(obj.leftSwipe) ? obj.leftSwipe : DEFAULT_SWIPE_PREFS.leftSwipe,
    };
  } catch {
    return DEFAULT_SWIPE_PREFS;
  }
}

interface SwipePrefsContextValue {
  prefs: SwipePrefs;
  setPrefs: (next: SwipePrefs) => void;
  /** False until the persisted value has been read, so rows don't flash defaults. */
  ready: boolean;
}

const SwipePrefsContext = createContext<SwipePrefsContextValue | null>(null);

export function SwipePrefsProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefsState] = useState<SwipePrefs>(DEFAULT_SWIPE_PREFS);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    SecureStore.getItemAsync(STORE_KEY)
      .then((raw) => {
        if (active) setPrefsState(parse(raw));
      })
      .catch(() => {
        /* fall back to defaults */
      })
      .finally(() => {
        if (active) setReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const value = useMemo<SwipePrefsContextValue>(
    () => ({
      prefs,
      ready,
      setPrefs: (next) => {
        setPrefsState(next);
        void SecureStore.setItemAsync(STORE_KEY, JSON.stringify(next)).catch(() => {});
      },
    }),
    [prefs, ready],
  );

  return <SwipePrefsContext.Provider value={value}>{children}</SwipePrefsContext.Provider>;
}

export function useSwipePrefs(): SwipePrefsContextValue {
  const ctx = useContext(SwipePrefsContext);
  if (!ctx) throw new Error('useSwipePrefs must be used within a SwipePrefsProvider');
  return ctx;
}
