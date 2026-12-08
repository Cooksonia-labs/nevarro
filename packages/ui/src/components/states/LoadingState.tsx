import type { ReactNode } from 'react';
import { Skeleton } from './Skeleton';

interface Props {
  /** Optional aria-label so screen readers announce what's loading. */
  ariaLabel?: string;
  /** Number of stacked skeleton rows. Default 3. */
  rows?: number;
  /** Custom shape — pass children to opt out of the default rows. */
  children?: ReactNode;
  className?: string;
}

/**
 * Skeleton placeholder for content loads. Pair with `delay` if you
 * want to avoid flash on sub-200ms loads — keep the spinner reserved
 * for action confirmations only.
 *
 * Default: three skeleton rows of varying width to suggest a list.
 * Pass `children` for a custom shape (form skeleton, chart skeleton).
 */
export function LoadingState({ ariaLabel, rows = 3, children, className }: Props) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label={ariaLabel ?? 'Loading'}
      data-testid="loading-state"
      className={['flex flex-col gap-2 p-4', className ?? ''].filter(Boolean).join(' ')}
    >
      {children ??
        Array.from({ length: rows }).map((_, i) => (
          <Skeleton key={i} height={14} width={`${100 - (i % 3) * 12}%`} />
        ))}
    </div>
  );
}
