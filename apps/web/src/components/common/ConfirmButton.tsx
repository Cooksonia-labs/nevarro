import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';

/**
 * A destructive button that needs two clicks: the first arms it and swaps the
 * label, the second commits.
 *
 * This is the app's "double-click to delete" — an armed confirm rather than a real
 * `dblclick`, which has no keyboard equivalent, no visible state, and no way to
 * discover the second click is coming. Transcribed from the pattern already
 * shipping on `pages/StackDetail.tsx`, with the disarm paths it was missing:
 * blur, Escape, and a timeout, so a button left armed on screen can't be
 * committed by an unrelated click minutes later.
 */
const DISARM_MS = 4000;

interface ConfirmButtonProps {
  label: string;
  /** Shown once armed. Say what the next click does. */
  confirmLabel?: string;
  onConfirm: () => void;
  disabled?: boolean;
  /** Layout + size only; the armed/idle colours are owned here. */
  className?: string;
  'data-testid'?: string;
}

export function ConfirmButton({
  label,
  confirmLabel = 'Click again to delete',
  onConfirm,
  disabled,
  className = '',
  'data-testid': testId,
}: ConfirmButtonProps) {
  const [armed, setArmed] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const disarm = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    setArmed(false);
  }, []);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  function onClick() {
    if (!armed) {
      setArmed(true);
      timerRef.current = setTimeout(() => setArmed(false), DISARM_MS);
      return;
    }
    disarm();
    onConfirm();
  }

  // Escape backs out of the armed state instead of bubbling up to whatever else
  // listens for it — in the Ask panel that would close the whole slide-over.
  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key !== 'Escape' || !armed) return;
    e.stopPropagation();
    disarm();
  }

  return (
    <button
      type="button"
      onClick={onClick}
      onBlur={disarm}
      onKeyDown={onKeyDown}
      disabled={disabled}
      aria-label={armed ? confirmLabel : label}
      data-armed={armed ? 'true' : undefined}
      {...(testId ? { 'data-testid': testId } : {})}
      className={`rounded-md px-2 py-1 text-xs font-semibold transition-colors disabled:opacity-50 ${
        armed
          ? 'text-[color:var(--danger)]'
          : 'text-[color:var(--text-muted)] hover:text-[color:var(--danger)]'
      } ${className}`}
    >
      {armed ? confirmLabel : label}
    </button>
  );
}
