import { useEffect, useState } from 'react';

interface Props {
  /** The currently-bound key chord (e.g. `j`, `Shift+a`, `?`). */
  value: string;
  onSave: (chord: string) => void;
  /** Disable while a mutation is in flight. */
  disabled?: boolean;
  /** Restore-default callback — surfaces a small "Reset" affordance. */
  onReset?: () => void;
  /** Override the read-mode label (defaults to the chord). */
  ariaLabel?: string;
}

const IGNORED_KEYS = new Set([
  'Shift',
  'Control',
  'Alt',
  'Meta',
  'CapsLock',
  'Tab',
  'NumLock',
  'ScrollLock',
  'Dead',
]);

function formatChord(event: KeyboardEvent): string {
  const parts: string[] = [];
  if (event.metaKey) parts.push('⌘');
  if (event.ctrlKey) parts.push('Ctrl');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey && event.key.length === 1 && /[a-zA-Z]/.test(event.key)) {
    // Shift+letter — keep the letter lowercase to keep the chord
    // distinguishable from plain caps-lock typing.
    parts.push('Shift');
    parts.push(event.key.toLowerCase());
  } else if (event.key === ' ') {
    parts.push('Space');
  } else if (event.key.length === 1) {
    parts.push(event.key);
  } else {
    parts.push(event.key);
  }
  return parts.join('+');
}

/**
 * Clean key-capture for shortcut rebinding. The read state shows the
 * current chord as a `<kbd>` pill. Press it to start capture; the
 * next non-modifier key press is read as the new chord. `Escape`
 * cancels.
 *
 * We intentionally don't catch arbitrary multi-key sequences — chords
 * with modifier + one key are enough for an inbox shortcut surface.
 */
export function KeyCaptureInput({ value, onSave, disabled, onReset, ariaLabel }: Props) {
  const [capturing, setCapturing] = useState(false);

  useEffect(() => {
    if (!capturing) return;
    const handle = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCapturing(false);
        return;
      }
      if (IGNORED_KEYS.has(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      const chord = formatChord(e);
      setCapturing(false);
      if (chord !== value) onSave(chord);
    };
    window.addEventListener('keydown', handle, true);
    return () => window.removeEventListener('keydown', handle, true);
  }, [capturing, value, onSave]);

  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setCapturing((c) => !c)}
        aria-label={ariaLabel ?? `Rebind shortcut, currently ${value}`}
        data-testid="key-capture"
        data-capturing={capturing ? '' : undefined}
        className={[
          'rounded border px-2 py-0.5 font-mono text-xs',
          capturing
            ? 'border-[color:var(--accent)] bg-[color:var(--n-50)] text-[color:var(--accent)] ring-2 ring-[color:var(--accent)]'
            : 'border-[color:var(--n-300)] bg-[color:var(--n-100)] text-[color:var(--n-900)] hover:bg-[color:var(--n-200)]',
          'disabled:cursor-not-allowed disabled:opacity-50',
        ].join(' ')}
      >
        {capturing ? 'Press a key…' : value}
      </button>
      {onReset ? (
        <button
          type="button"
          onClick={onReset}
          disabled={disabled}
          data-testid="key-capture-reset"
          className="text-[10px] uppercase tracking-wide text-[color:var(--text-muted)] hover:text-[color:var(--n-900)] disabled:cursor-not-allowed disabled:opacity-50"
        >
          Reset
        </button>
      ) : null}
    </span>
  );
}
