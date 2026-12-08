import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useReaderPrefs } from '../src/lib/reader/prefs';

describe('useReaderPrefs', () => {
  it('uses defaults when no localStorage values are stored', () => {
    const { result } = renderHook(() => useReaderPrefs());
    expect(result.current.prefs).toEqual({
      width: 'medium',
      size: 'default',
      theme: 'system',
    });
  });

  it('persists width / size / theme to localStorage', () => {
    const { result } = renderHook(() => useReaderPrefs());

    act(() => {
      result.current.setWidth('wide');
      result.current.setSize('large');
      result.current.setTheme('sepia');
    });

    expect(window.localStorage.getItem('nevarro:reader:width')).toBe('wide');
    expect(window.localStorage.getItem('nevarro:reader:size')).toBe('large');
    expect(window.localStorage.getItem('nevarro:reader:theme')).toBe('sepia');
  });

  it('restores stored values on next render', () => {
    window.localStorage.setItem('nevarro:reader:width', 'narrow');
    window.localStorage.setItem('nevarro:reader:size', 'cozy');
    window.localStorage.setItem('nevarro:reader:theme', 'true-black');

    const { result } = renderHook(() => useReaderPrefs());

    expect(result.current.prefs).toEqual({
      width: 'narrow',
      size: 'cozy',
      theme: 'true-black',
    });
  });

  it('ignores unknown stored values and falls back to defaults', () => {
    window.localStorage.setItem('nevarro:reader:width', 'enormous');

    const { result } = renderHook(() => useReaderPrefs());

    expect(result.current.prefs.width).toBe('medium');
  });
});
