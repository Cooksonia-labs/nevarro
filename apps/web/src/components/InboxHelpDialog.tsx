import { useEffect, useRef } from 'react';
import { resolveChord, SHORTCUTS, useShortcutBindings } from '../lib/shortcuts';

export interface InboxHelpDialogProps {
  open: boolean;
  onClose: () => void;
}

const POINTER_HINTS: Array<{ keys: string; description: string }> = [
  { keys: 'Shift+click', description: 'Range-select issues' },
  { keys: '⌘+click', description: 'Toggle issue selection' },
];

export function InboxHelpDialog({ open, onClose }: InboxHelpDialogProps) {
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const { bindings } = useShortcutBindings();

  useEffect(() => {
    if (open) closeButtonRef.current?.focus();
  }, [open]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="inbox-help-title"
      data-testid="inbox-help"
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="material-strong w-full max-w-md rounded-2xl border border-[color:var(--material-border)] p-6 shadow-xl"
      >
        <div className="flex items-center justify-between">
          <h2 id="inbox-help-title" className="text-base font-semibold">
            Keyboard shortcuts
          </h2>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close help"
            className="rounded px-2 py-1 text-sm text-muted hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            ×
          </button>
        </div>
        <ul className="mt-4 grid grid-cols-1 gap-y-2 text-sm">
          {SHORTCUTS.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-3">
              <span className="text-neutral-600">{s.description}</span>
              <kbd className="rounded border border-neutral-300 bg-neutral-100 px-1.5 py-0.5 font-mono text-xs">
                {resolveChord(s.id, bindings)}
              </kbd>
            </li>
          ))}
          {POINTER_HINTS.map((s) => (
            <li key={s.keys} className="flex items-center justify-between gap-3">
              <span className="text-neutral-600">{s.description}</span>
              <kbd className="rounded border border-neutral-300 bg-neutral-100 px-1.5 py-0.5 font-mono text-xs">
                {s.keys}
              </kbd>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
