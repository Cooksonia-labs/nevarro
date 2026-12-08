import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useTypedWord } from '../src/lib/delight/use-typed-word';

function press(key: string) {
  document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
}
function typeWord(word: string) {
  for (const ch of word) press(ch);
}

describe('useTypedWord', () => {
  it('fires when the word is typed', () => {
    const onTrigger = vi.fn();
    renderHook(() => useTypedWord('snake', onTrigger));
    typeWord('snake');
    expect(onTrigger).toHaveBeenCalledTimes(1);
  });

  it('fires mid-stream via the rolling buffer', () => {
    const onTrigger = vi.fn();
    renderHook(() => useTypedWord('snake', onTrigger));
    typeWord('zzsnake');
    expect(onTrigger).toHaveBeenCalledTimes(1);
  });

  it('is case-insensitive', () => {
    const onTrigger = vi.fn();
    renderHook(() => useTypedWord('snake', onTrigger));
    typeWord('SNAKE');
    expect(onTrigger).toHaveBeenCalledTimes(1);
  });

  it('ignores keystrokes inside a text field', () => {
    const onTrigger = vi.fn();
    renderHook(() => useTypedWord('snake', onTrigger));
    const input = document.createElement('input');
    document.body.appendChild(input);
    for (const ch of 'snake') {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true }));
    }
    expect(onTrigger).not.toHaveBeenCalled();
    input.remove();
  });

  it('resets the buffer on a non-letter key', () => {
    const onTrigger = vi.fn();
    renderHook(() => useTypedWord('snake', onTrigger));
    typeWord('sna');
    press(' ');
    typeWord('ke');
    expect(onTrigger).not.toHaveBeenCalled();
  });

  it('does not fire on a Ctrl chord', () => {
    const onTrigger = vi.fn();
    renderHook(() => useTypedWord('snake', onTrigger));
    'snak'.split('').forEach(press);
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'e', ctrlKey: true, bubbles: true }),
    );
    expect(onTrigger).not.toHaveBeenCalled();
  });
});
