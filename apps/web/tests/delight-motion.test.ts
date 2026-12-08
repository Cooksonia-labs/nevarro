import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useMotionEnabled } from '../src/lib/delight/motion';
import { setDelightPrefs } from '../src/lib/delight/prefs';

function stubMatchMedia(reduce: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: reduce,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

describe('useMotionEnabled', () => {
  afterEach(() => {
    Reflect.deleteProperty(window, 'matchMedia');
  });

  it('is enabled when the OS allows motion and reduceEffects is off', () => {
    stubMatchMedia(false);
    const { result } = renderHook(() => useMotionEnabled());
    expect(result.current).toBe(true);
  });

  it('is disabled when the OS requests reduced motion', () => {
    stubMatchMedia(true);
    const { result } = renderHook(() => useMotionEnabled());
    expect(result.current).toBe(false);
  });

  it('is disabled when the in-app reduce switch is on, even if the OS allows motion', () => {
    stubMatchMedia(false);
    setDelightPrefs({ reduceEffects: true });
    const { result } = renderHook(() => useMotionEnabled());
    expect(result.current).toBe(false);
  });
});
