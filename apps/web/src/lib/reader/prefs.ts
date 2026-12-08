import { useEffect, useState } from 'react';

export type ReaderWidth = 'narrow' | 'medium' | 'wide';
export type ReaderSize = 'cozy' | 'default' | 'large';
export type ReaderTheme = 'system' | 'light' | 'dark' | 'sepia' | 'high-contrast' | 'true-black';

export interface ReaderPrefs {
  width: ReaderWidth;
  size: ReaderSize;
  theme: ReaderTheme;
}

const DEFAULTS: ReaderPrefs = { width: 'medium', size: 'default', theme: 'system' };

const KEY_WIDTH = 'nevarro:reader:width';
const KEY_SIZE = 'nevarro:reader:size';
const KEY_THEME = 'nevarro:reader:theme';

const WIDTHS: ReadonlyArray<ReaderWidth> = ['narrow', 'medium', 'wide'];
const SIZES: ReadonlyArray<ReaderSize> = ['cozy', 'default', 'large'];
const THEMES: ReadonlyArray<ReaderTheme> = [
  'system',
  'light',
  'dark',
  'sepia',
  'high-contrast',
  'true-black',
];

function readKey<T extends string>(key: string, allowed: ReadonlyArray<T>, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  const stored = window.localStorage.getItem(key);
  return stored && (allowed as ReadonlyArray<string>).includes(stored) ? (stored as T) : fallback;
}

function loadPrefs(): ReaderPrefs {
  return {
    width: readKey(KEY_WIDTH, WIDTHS, DEFAULTS.width),
    size: readKey(KEY_SIZE, SIZES, DEFAULTS.size),
    theme: readKey(KEY_THEME, THEMES, DEFAULTS.theme),
  };
}

export function useReaderPrefs() {
  const [prefs, setPrefs] = useState<ReaderPrefs>(() => loadPrefs());

  useEffect(() => {
    window.localStorage.setItem(KEY_WIDTH, prefs.width);
    window.localStorage.setItem(KEY_SIZE, prefs.size);
    window.localStorage.setItem(KEY_THEME, prefs.theme);
  }, [prefs]);

  return {
    prefs,
    setWidth: (width: ReaderWidth) => setPrefs((p) => ({ ...p, width })),
    setSize: (size: ReaderSize) => setPrefs((p) => ({ ...p, size })),
    setTheme: (theme: ReaderTheme) => setPrefs((p) => ({ ...p, theme })),
  };
}

export const WIDTH_PX: Record<ReaderWidth, number> = {
  narrow: 640,
  medium: 720,
  wide: 820,
};

export const PROSE_SIZE: Record<ReaderSize, 'sm' | 'base' | 'lg'> = {
  cozy: 'sm',
  default: 'base',
  large: 'lg',
};

/**
 * The `data-reader-theme` value for a reader's choice, or undefined to inherit
 * the app theme.
 *
 * Only `system` inherits. `light` and `dark` used to return undefined too,
 * which made choosing either a **silent no-op**: the control moved, nothing
 * changed, and the reader was left looking at whatever the app theme already
 * was. They are real choices — "keep the app dark but read in light" is the
 * whole reason a reader theme exists separately — so they now stamp the
 * attribute like every other value, and `reader-themes.css` answers them.
 */
export function readerThemeAttr(theme: ReaderTheme): string | undefined {
  return theme === 'system' ? undefined : theme;
}
