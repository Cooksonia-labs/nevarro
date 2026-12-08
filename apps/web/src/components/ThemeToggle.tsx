import { useEffect, useSyncExternalStore } from 'react';
import { Moon, Sun } from '@nevarro/ui';
import {
  getThemePreference,
  initTheme,
  resolveTheme,
  setThemePreference,
  subscribeTheme,
  type ThemePreference,
} from '../lib/theme';

// Cycle order: System (follow the computer) → Light → Dark → System.
const CYCLE: ThemePreference[] = ['system', 'light', 'dark'];
const LABEL: Record<ThemePreference, string> = {
  system: 'System',
  light: 'Light',
  dark: 'Dark',
};

/**
 * Theme control backed by the shared `lib/theme` store. It only reflects/sets
 * the global preference — it never applies the theme on its own mount, so it
 * can't flip the theme when (e.g.) the account menu opens. `system` follows the
 * OS `prefers-color-scheme` live.
 */
export function ThemeToggle() {
  const preference = useSyncExternalStore<ThemePreference>(
    subscribeTheme,
    getThemePreference,
    () => 'system',
  );

  // Belt-and-suspenders: ensure the store is applied + tracking even if this
  // toggle renders before main.tsx's initTheme (idempotent).
  useEffect(() => {
    initTheme();
  }, []);

  const next = CYCLE[(CYCLE.indexOf(preference) + 1) % CYCLE.length] ?? 'system';
  const isDark = resolveTheme(preference) === 'dark';

  return (
    <button
      type="button"
      onClick={() => setThemePreference(next)}
      aria-label={`Theme: ${LABEL[preference]}. Switch to ${LABEL[next]}.`}
      title={`Theme: ${LABEL[preference]} — click for ${LABEL[next]}`}
      className="inline-flex items-center gap-2 rounded-md border border-neutral-300 px-3 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
    >
      {isDark ? <Sun size={16} /> : <Moon size={16} />}
      <span>{LABEL[preference]}</span>
    </button>
  );
}
