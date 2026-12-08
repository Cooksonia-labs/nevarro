import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { resolveChord, SHORTCUTS, useShortcutBindings } from '../src/lib/shortcuts';

describe('resolveChord', () => {
  it('returns the override when set, otherwise the factory default', () => {
    expect(resolveChord('next-issue', {})).toBe('j');
    expect(resolveChord('next-issue', { 'next-issue': 'g' })).toBe('g');
  });
});

describe('useShortcutBindings', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });
  afterEach(() => {
    window.localStorage.clear();
  });

  it('seeds from localStorage on mount', () => {
    window.localStorage.setItem('nevarro:shortcuts:v1', JSON.stringify({ 'next-issue': 'n' }));
    const { result } = renderHook(() => useShortcutBindings());
    expect(result.current.bindings['next-issue']).toBe('n');
  });

  it('setBinding persists to localStorage', () => {
    const { result } = renderHook(() => useShortcutBindings());
    act(() => result.current.setBinding('archive', 'x'));
    expect(result.current.bindings.archive).toBe('x');
    const stored = JSON.parse(window.localStorage.getItem('nevarro:shortcuts:v1') ?? '{}');
    expect(stored.archive).toBe('x');
  });

  it('resetBinding removes the override for that id only', () => {
    const { result } = renderHook(() => useShortcutBindings());
    act(() => result.current.setBinding('archive', 'x'));
    act(() => result.current.setBinding('save', 'p'));
    act(() => result.current.resetBinding('archive'));
    expect(result.current.bindings.archive).toBeUndefined();
    expect(result.current.bindings.save).toBe('p');
  });

  it('resetAll wipes every override and the storage key', () => {
    const { result } = renderHook(() => useShortcutBindings());
    act(() => result.current.setBinding('archive', 'x'));
    act(() => result.current.resetAll());
    expect(result.current.bindings).toEqual({});
    expect(window.localStorage.getItem('nevarro:shortcuts:v1')).toBe('{}');
  });

  it('SHORTCUTS includes all expected ids and one non-rebindable', () => {
    const ids = SHORTCUTS.map((s) => s.id);
    expect(ids).toContain('next-issue');
    expect(ids).toContain('close-preview');
    expect(SHORTCUTS.find((s) => s.id === 'close-preview')?.rebindable).toBe(false);
  });
});
