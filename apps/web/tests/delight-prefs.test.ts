import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { getDelightPrefs, setDelightPrefs, useDelightPrefs } from '../src/lib/delight/prefs';

describe('delight prefs', () => {
  it('defaults to the quiet end (sound off, effects not reduced)', () => {
    const { result } = renderHook(() => useDelightPrefs());
    expect(result.current).toEqual({ sound: false, reduceEffects: false });
  });

  it('persists updates and reflects them reactively', () => {
    const { result } = renderHook(() => useDelightPrefs());
    act(() => setDelightPrefs({ sound: true }));
    expect(result.current.sound).toBe(true);
    expect(getDelightPrefs().sound).toBe(true);
    expect(JSON.parse(window.localStorage.getItem('nevarro:delight:v1')!)).toMatchObject({
      sound: true,
    });
  });

  it('merges patches without dropping the other key', () => {
    setDelightPrefs({ sound: true });
    setDelightPrefs({ reduceEffects: true });
    expect(getDelightPrefs()).toEqual({ sound: true, reduceEffects: true });
  });

  it('falls back to defaults on malformed storage', () => {
    window.localStorage.setItem('nevarro:delight:v1', '{not json');
    expect(getDelightPrefs()).toEqual({ sound: false, reduceEffects: false });
  });

  it('mirrors reduceEffects onto <html data-reduce-effects> for CSS gates', () => {
    setDelightPrefs({ reduceEffects: true });
    expect(document.documentElement.hasAttribute('data-reduce-effects')).toBe(true);
    setDelightPrefs({ reduceEffects: false });
    expect(document.documentElement.hasAttribute('data-reduce-effects')).toBe(false);
  });
});
