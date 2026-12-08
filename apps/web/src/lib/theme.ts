/**
 * App theme controller. Single source of truth for light/dark, applied once at
 * startup (see `initTheme` in `main.tsx` and the no-flash inline script in
 * `index.html`) — NOT inside a component effect, so the theme is correct from
 * first paint and doesn't "flip" when a `ThemeToggle` happens to mount (e.g.
 * when the account menu opens).
 *
 * Three preferences persisted under `nevarro:theme`:
 *   - `system` (default, key absent) — follows the OS `prefers-color-scheme`
 *     live; this is what "track the computer" means.
 *   - `light` / `dark` — an explicit override the user picked.
 */

const STORAGE_KEY = 'nevarro:theme';

export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

function darkMediaQuery(): MediaQueryList | null {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null;
}

/** The stored preference, defaulting to `system` when absent/unknown. */
export function getThemePreference(): ThemePreference {
  if (typeof localStorage === 'undefined') return 'system';
  const stored = localStorage.getItem(STORAGE_KEY);
  return stored === 'light' || stored === 'dark' ? stored : 'system';
}

/** The effective light/dark, resolving `system` against the OS at call time. */
export function resolveTheme(pref: ThemePreference = getThemePreference()): ResolvedTheme {
  if (pref === 'light' || pref === 'dark') return pref;
  return darkMediaQuery()?.matches ? 'dark' : 'light';
}

function applyResolved(resolved: ResolvedTheme): void {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle('dark', resolved === 'dark');
  // Tell the browser which scheme the page is actually in, so it themes the
  // surfaces CSS cannot reach: the root scrollbar, form controls, and the
  // canvas painted before first paint.
  //
  // It must be on the root element. Applied to `body` the window's own
  // rendering context stays light, which is why a dark page could still show a
  // light scrollbar. `index.css` carries `color-scheme: light dark` as the
  // no-JS default, so the OS setting wins if this never runs; this narrows it
  // to the *resolved* value, which is what a reader who pinned light on a dark
  // OS is asking for.
  document.documentElement.style.colorScheme = resolved;
}

const listeners = new Set<() => void>();
function emit(): void {
  for (const l of listeners) l();
}

/** Subscribe to preference/resolution changes (for `useSyncExternalStore`). */
export function subscribeTheme(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

/** Set (and persist) the preference, applying it immediately. */
export function setThemePreference(pref: ThemePreference): void {
  if (typeof localStorage !== 'undefined') {
    if (pref === 'system') localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, pref);
  }
  applyResolved(resolveTheme(pref));
  emit();
}

let listenersBound = false;

/**
 * Apply the current theme and (once) wire live tracking: OS changes update the
 * DOM while in `system` mode, and `storage` events keep other tabs in step.
 * Idempotent — safe to call from both `main.tsx` and a component effect.
 */
export function initTheme(): void {
  applyResolved(resolveTheme());
  if (listenersBound) return;
  listenersBound = true;

  darkMediaQuery()?.addEventListener('change', () => {
    if (getThemePreference() === 'system') {
      applyResolved(resolveTheme());
      emit();
    }
  });
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', (e) => {
      if (e.key === STORAGE_KEY) {
        applyResolved(resolveTheme());
        emit();
      }
    });
  }
}
