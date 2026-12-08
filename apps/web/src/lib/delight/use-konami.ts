import { useEffect, useRef } from 'react';

/**
 * The Konami code (Task 4.13, step 6) — the one easter egg, not five.
 *
 * Fires `onTrigger` after ↑ ↑ ↓ ↓ ← → ← → B A, entered anywhere that isn't a
 * text field. A wrong key resets progress (but a key that matches the start
 * of the sequence re-seeds it, so fat-fingering doesn't lock you out).
 */
const SEQUENCE = [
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

export function useKonami(onTrigger: () => void): void {
  const onTriggerRef = useRef(onTrigger);
  onTriggerRef.current = onTrigger;
  const progressRef = useRef(0);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (key === SEQUENCE[progressRef.current]) {
        progressRef.current += 1;
        if (progressRef.current === SEQUENCE.length) {
          progressRef.current = 0;
          onTriggerRef.current();
        }
      } else {
        progressRef.current = key === SEQUENCE[0] ? 1 : 0;
      }
    }

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
}
