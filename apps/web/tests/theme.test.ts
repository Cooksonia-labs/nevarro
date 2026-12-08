import { describe, it, expect, beforeEach, vi } from 'vitest';

/**
 * Live OS tracking can't be exercised via Playwright (`emulateMedia` changes
 * `matches` but doesn't dispatch a `change` event), so verify the listener
 * logic directly: capture the handler `initTheme` registers and fire it.
 */
function mockMatchMedia() {
  let matches = false;
  let handler: ((e: { matches: boolean }) => void) | null = null;
  window.matchMedia = vi.fn().mockImplementation(() => ({
    get matches() {
      return matches;
    },
    media: '(prefers-color-scheme: dark)',
    addEventListener: (_: string, h: (e: { matches: boolean }) => void) => {
      handler = h;
    },
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
    onchange: null,
  })) as unknown as typeof window.matchMedia;
  return {
    setOs(dark: boolean) {
      matches = dark;
      handler?.({ matches: dark });
    },
    hasHandler: () => typeof handler === 'function',
  };
}

const hasDark = () => document.documentElement.classList.contains('dark');

describe('theme live OS tracking', () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    document.documentElement.classList.remove('dark');
  });

  it('follows the OS live while in system mode', async () => {
    const os = mockMatchMedia();
    const { initTheme } = await import('../src/lib/theme');
    initTheme(); // system (no stored pref), OS light
    expect(hasDark()).toBe(false);
    expect(os.hasHandler()).toBe(true);

    os.setOs(true); // computer switches to dark
    expect(hasDark()).toBe(true);

    os.setOs(false); // computer switches back to light
    expect(hasDark()).toBe(false);
  });

  it('ignores OS changes when an explicit preference is set', async () => {
    const os = mockMatchMedia();
    localStorage.setItem('nevarro:theme', 'light');
    const { initTheme } = await import('../src/lib/theme');
    initTheme();
    expect(hasDark()).toBe(false);

    os.setOs(true); // OS dark, but the user pinned light
    expect(hasDark()).toBe(false);
  });
});

describe('color-scheme on the root element', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.className = '';
    document.documentElement.style.colorScheme = '';
    vi.resetModules();
  });

  it('follows the resolved theme, not just the `dark` class', async () => {
    // The class themes what our CSS paints. `color-scheme` themes what it
    // cannot reach — the root scrollbar, form controls and the canvas painted
    // before first paint. Setting one without the other is how a dark page
    // ends up with a light scrollbar down its edge.
    const os = mockMatchMedia();
    os.setOs(true);
    const { initTheme, setThemePreference } = await import('../src/lib/theme');

    initTheme();
    expect(document.documentElement.style.colorScheme).toBe('dark');

    setThemePreference('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe('light');

    setThemePreference('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });

  it('tracks the OS while the preference is `system`', async () => {
    const os = mockMatchMedia();
    os.setOs(false);
    const { initTheme } = await import('../src/lib/theme');
    initTheme();
    expect(document.documentElement.style.colorScheme).toBe('light');

    os.setOs(true);
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });
});
