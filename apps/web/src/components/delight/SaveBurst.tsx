import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { BookOpen } from '@nevarro/ui';
import { useMotionEnabled } from '../../lib/delight/motion';

const DEFAULT_BUTTON_CLASS =
  'inline-flex h-7 w-7 items-center justify-center rounded text-neutral-600 hover:bg-neutral-200 hover:text-neutral-900 dark:hover:bg-neutral-700 dark:hover:text-neutral-100';

export interface SaveBurstProps {
  onSave: () => void;
  label?: string;
  size?: number;
  /** Override the button chrome; defaults to the inbox quick-action look. */
  className?: string;
}

/**
 * The save affordance with a flush-and-spring (Task 4.13, step 1).
 *
 * Uses the curated `BookOpen` glyph — Nevarro's "save = add to reading list"
 * icon — rather than a bookmark, which the 10-icon set deliberately dropped.
 * On click it briefly flushes accent and springs (the visual "saved!"),
 * then calls `onSave`. This component is intentionally visual-only: the
 * tock + once-a-day confetti are fired by the save *handler* so keyboard
 * and preview-pane saves get them too, without this button knowing.
 *
 * When motion is disabled the spring is skipped and it behaves as a plain
 * button.
 */
export function SaveBurst({ onSave, label = 'Save', size = 14, className }: SaveBurstProps) {
  const motionEnabled = useMotionEnabled();
  const [bursting, setBursting] = useState(false);
  const timeoutRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
    },
    [],
  );

  const handleClick = useCallback(
    (e: MouseEvent) => {
      e.stopPropagation();
      if (motionEnabled) {
        setBursting(true);
        if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
        timeoutRef.current = window.setTimeout(() => setBursting(false), 380);
      }
      onSave();
    },
    [motionEnabled, onSave],
  );

  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={handleClick}
      data-bursting={bursting ? 'true' : 'false'}
      className={className ?? DEFAULT_BUTTON_CLASS}
    >
      <span
        className={
          bursting ? 'inline-flex animate-save-pop text-[color:var(--accent)]' : 'inline-flex'
        }
      >
        <BookOpen size={size} />
      </span>
    </button>
  );
}
