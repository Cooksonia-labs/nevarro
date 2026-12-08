import { useEffect, useRef } from 'react';

function isEditable(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT' ||
      target.isContentEditable)
  );
}

/**
 * Fires `onTrigger` when the user types `word` anywhere outside a text field.
 * Letters roll into a small buffer capped at the word's length, so typing the
 * word — even mid-sentence — fires it exactly once. Case-insensitive; any
 * non-letter key (or a modifier chord) clears the buffer.
 *
 * Powers the typed-word easter eggs (`snake`). Independent of
 * the brand egg, which needs a Ctrl+Shift+? chord.
 */
export function useTypedWord(word: string, onTrigger: () => void): void {
  const onTriggerRef = useRef(onTrigger);
  onTriggerRef.current = onTrigger;
  const target = word.toLowerCase();
  const bufferRef = useRef('');

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (isEditable(e.target)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) {
        bufferRef.current = '';
        return;
      }

      if (/^[a-zA-Z]$/.test(e.key)) {
        bufferRef.current = (bufferRef.current + e.key.toLowerCase()).slice(-target.length);
        if (bufferRef.current === target) {
          bufferRef.current = '';
          onTriggerRef.current();
        }
      } else if (e.key !== 'Shift') {
        bufferRef.current = '';
      }
    }

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [target]);
}
