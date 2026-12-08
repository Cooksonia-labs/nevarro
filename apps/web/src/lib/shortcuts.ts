import { useCallback, useEffect, useState } from 'react';

/**
 * Single source of truth for the inbox keyboard shortcuts. Add a new
 * shortcut here and it shows up in every surface that lists them
 * (settings rebind table, InboxHelpDialog cheatsheet, the inbox
 * keydown handler).
 *
 * Modifier-less single-key chords (j, k, ?, /) are the bar — only
 * promote to chords with modifiers when there's a real collision.
 */
export interface ShortcutDef {
  id: ShortcutId;
  /** Short label shown next to the chord. */
  description: string;
  /** Factory default — what `Reset` restores to. */
  defaultChord: string;
  /** When false the row is read-only (e.g. system gestures like Esc). */
  rebindable?: boolean;
}

export type ShortcutId =
  | 'next-issue'
  | 'prev-issue'
  | 'open-issue'
  | 'archive'
  | 'save'
  | 'snooze'
  | 'unsubscribe'
  | 'focus-search'
  | 'show-help'
  | 'close-preview';

export const SHORTCUTS: ReadonlyArray<ShortcutDef> = [
  { id: 'next-issue', description: 'Move to next issue', defaultChord: 'j', rebindable: true },
  { id: 'prev-issue', description: 'Move to previous issue', defaultChord: 'k', rebindable: true },
  {
    id: 'open-issue',
    description: 'Open the active issue',
    defaultChord: 'Enter',
    rebindable: true,
  },
  { id: 'archive', description: 'Archive the active issue', defaultChord: 'e', rebindable: true },
  { id: 'save', description: 'Save the active issue', defaultChord: 's', rebindable: true },
  { id: 'snooze', description: 'Snooze the active issue', defaultChord: 'z', rebindable: true },
  {
    id: 'unsubscribe',
    description: 'Unsubscribe from the active sender',
    defaultChord: 'u',
    rebindable: true,
  },
  { id: 'focus-search', description: 'Focus the search box', defaultChord: '/', rebindable: true },
  { id: 'show-help', description: 'Show keyboard shortcuts', defaultChord: '?', rebindable: true },
  {
    id: 'close-preview',
    description: 'Close preview or dismiss dialog',
    defaultChord: 'Escape',
    rebindable: false,
  },
] as const;

const STORAGE_KEY = 'nevarro:shortcuts:v1';

export type ShortcutBindings = Partial<Record<ShortcutId, string>>;

function read(): ShortcutBindings {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object') return parsed as ShortcutBindings;
    return {};
  } catch {
    return {};
  }
}

function write(bindings: ShortcutBindings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(bindings));
  } catch {
    /* quota / privacy mode — fall back to in-memory */
  }
}

/** Looks up the active chord for `id`, defaulting to its factory binding. */
export function resolveChord(id: ShortcutId, overrides: ShortcutBindings): string {
  const fallback = SHORTCUTS.find((s) => s.id === id)?.defaultChord ?? '';
  return overrides[id] ?? fallback;
}

/**
 * React hook that returns the current bindings plus a small API to
 * mutate them. Persists to localStorage; cross-tab updates ride the
 * `storage` event so a rebind on one tab updates the others.
 */
export function useShortcutBindings() {
  const [bindings, setBindings] = useState<ShortcutBindings>(() => read());

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) setBindings(read());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const setBinding = useCallback((id: ShortcutId, chord: string) => {
    setBindings((prev) => {
      const next = { ...prev, [id]: chord };
      write(next);
      return next;
    });
  }, []);

  const resetBinding = useCallback((id: ShortcutId) => {
    setBindings((prev) => {
      const next = { ...prev };
      delete next[id];
      write(next);
      return next;
    });
  }, []);

  const resetAll = useCallback(() => {
    setBindings({});
    write({});
  }, []);

  return { bindings, setBinding, resetBinding, resetAll };
}
