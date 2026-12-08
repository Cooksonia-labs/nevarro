import { useEffect, useRef } from 'react';

/**
 * Hidden brand-gallery shortcut: type the word "nevarro" then press
 * Ctrl+Shift+? to jump to the `/dev/components` brand gallery.
 *
 * Like the Konami egg, it's ignored inside text fields so it never fights
 * real typing. The typed letters roll into a small buffer; the chord only
 * fires when that buffer currently ends with "nevarro". Holding Ctrl/Shift to
 * reach `?` doesn't clear the buffer, so the sequence stays intact.
 */
const SEQUENCE = 'nevarro';

function isEditable(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT' ||
      target.isContentEditable)
  );
}

export function useBrandEgg(onTrigger: () => void): void {
  const onTriggerRef = useRef(onTrigger);
  onTriggerRef.current = onTrigger;
  const bufferRef = useRef('');

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (isEditable(e.target)) return;

      // The chord: Ctrl+Shift+? ('?' on most layouts; '/' as a fallback).
      if (e.ctrlKey && e.shiftKey && (e.key === '?' || e.key === '/')) {
        if (bufferRef.current.endsWith(SEQUENCE)) {
          e.preventDefault();
          bufferRef.current = '';
          onTriggerRef.current();
        }
        return;
      }

      if (/^[a-zA-Z]$/.test(e.key)) {
        bufferRef.current = (bufferRef.current + e.key.toLowerCase()).slice(-SEQUENCE.length);
      } else if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) {
        bufferRef.current = '';
      }
    }

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
}
