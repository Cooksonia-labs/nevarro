import { beforeEach, describe, expect, it, vi } from 'vitest';

const REAL_ICON = '/favicon.svg';

/**
 * `favicon.ts` keeps the real icon's href in module-level state, captured once
 * and never re-read. That cache is exactly what these specs are about, so each
 * one gets a genuinely fresh module — sharing it would leave the later specs
 * asserting against a capture some earlier spec already made.
 */
async function freshModules() {
  vi.resetModules();
  return {
    favicon: await import('../src/lib/delight/favicon'),
    pixelFavicon: await import('../src/lib/delight/pixel-favicon'),
  };
}

function iconHref(): string | null {
  return document.querySelector<HTMLLinkElement>('link[rel~="icon"]')?.getAttribute('href') ?? null;
}

beforeEach(() => {
  document.head.replaceChildren();
  const link = document.createElement('link');
  link.rel = 'icon';
  link.setAttribute('href', REAL_ICON);
  document.head.appendChild(link);
});

describe('favicon override', () => {
  it('swaps the tab icon and puts the real one back', async () => {
    const { favicon } = await freshModules();

    favicon.setFaviconOverride('data:image/png;base64,AAAA');
    expect(iconHref()).toBe('data:image/png;base64,AAAA');

    favicon.setFaviconOverride(null);
    expect(iconHref()).toBe(REAL_ICON);
  });

  /**
   * The whole reason the override is a layer rather than a plain `setAttribute`.
   *
   * `startFaviconPulse` caches whatever it finds as "the original" the first
   * time it runs. If the egg swapped the href directly, a background sync
   * starting while the egg was on would capture the *pixel* icon as the
   * original — and every stop from then on, egg or no egg, would restore to it.
   */
  it('survives a sync pulse starting and stopping underneath it', async () => {
    const { favicon } = await freshModules();

    favicon.setFaviconOverride('data:image/png;base64,PIXEL');
    favicon.startFaviconPulse();
    favicon.stopFaviconPulse();
    // Back to the egg's icon, because the egg is still on.
    expect(iconHref()).toBe('data:image/png;base64,PIXEL');

    favicon.setFaviconOverride(null);
    expect(iconHref()).toBe(REAL_ICON);
  });

  it('captures the real icon even when the egg swaps it before any sync', async () => {
    const { favicon } = await freshModules();

    // The override is the first thing ever to touch the link — so it, not the
    // pulse, is what has to record the real href.
    favicon.setFaviconOverride('data:image/png;base64,PIXEL');
    favicon.setFaviconOverride(null);
    favicon.startFaviconPulse();
    favicon.stopFaviconPulse();
    expect(iconHref()).toBe(REAL_ICON);
  });
});

describe('pixel favicon', () => {
  // jsdom has no 2D canvas context and no Path2D, so the render bails before
  // toDataURL. It must leave the tab icon untouched rather than blanking it.
  it('leaves the favicon alone where it cannot be drawn', async () => {
    const { pixelFavicon } = await freshModules();

    expect(() => pixelFavicon.setPixelFavicon()).not.toThrow();
    expect(iconHref()).toBe(REAL_ICON);
  });
});
