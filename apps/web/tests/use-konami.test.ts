import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useKonami } from '../src/lib/delight/use-konami';

const KONAMI = [
  'ArrowUp',
  'ArrowUp',
  'ArrowDown',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'ArrowLeft',
  'ArrowRight',
  'b',
  'a',
];

function press(key: string) {
  document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
}

describe('useKonami', () => {
  it('fires once after the full sequence', () => {
    const onTrigger = vi.fn();
    renderHook(() => useKonami(onTrigger));
    KONAMI.forEach(press);
    expect(onTrigger).toHaveBeenCalledTimes(1);
  });

  it('does not fire on a partial / interrupted sequence', () => {
    const onTrigger = vi.fn();
    renderHook(() => useKonami(onTrigger));
    ['ArrowUp', 'ArrowUp', 'ArrowDown', 'x'].forEach(press);
    expect(onTrigger).not.toHaveBeenCalled();
  });

  it('still fires when re-entered cleanly after a wrong key', () => {
    const onTrigger = vi.fn();
    renderHook(() => useKonami(onTrigger));
    press('ArrowDown'); // wrong opener
    KONAMI.forEach(press);
    expect(onTrigger).toHaveBeenCalledTimes(1);
  });
});
