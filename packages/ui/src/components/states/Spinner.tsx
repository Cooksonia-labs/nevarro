interface Props {
  /** Size in px. Default 14. */
  size?: number;
  className?: string;
  /** Hidden by default; set true to let SR users hear "Working". */
  announce?: boolean;
}

/**
 * Spinner is reserved for **action confirmations** — the moment after
 * a button click, while a save / send / swap is in flight. Don't use
 * it for content loads; reach for `LoadingState` (skeletons) instead.
 *
 * Uses the brand accent so a save button's inline spinner feels
 * like part of the button, not a generic spinner from another world.
 */
export function Spinner({ size = 14, className, announce = false }: Props) {
  return (
    <span
      role={announce ? 'status' : 'presentation'}
      aria-label={announce ? 'Working' : undefined}
      aria-hidden={announce ? undefined : true}
      data-testid="spinner"
      style={{ width: size, height: size, borderWidth: Math.max(1, Math.round(size / 8)) }}
      className={[
        'inline-block animate-spin rounded-full border-current border-t-transparent',
        className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
    />
  );
}
