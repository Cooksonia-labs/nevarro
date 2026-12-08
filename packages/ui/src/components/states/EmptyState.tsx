import type { ReactNode } from 'react';

export type EmptyStateVariant = 'first-run' | 'filtered' | 'terminal';

interface Props {
  /**
   * `first-run` — the user has never had data here. Pair with a
   * welcoming CTA: "Add a newsletter", "Browse subscriptions", etc.
   *
   * `filtered` — the surface *has* data, but the active filter or
   * search hides it. Pair with a "Clear filter" CTA.
   *
   * `terminal` — a folder that was once full is now intentionally
   * empty (archived clear, snoozed cleared). Pair with a small,
   * affirming line rather than a CTA.
   */
  variant: EmptyStateVariant;
  illustration: ReactNode;
  title: string;
  description?: string;
  /** Optional primary action (button, link). */
  cta?: ReactNode;
  /** Optional secondary action shown alongside the CTA. */
  secondaryAction?: ReactNode;
  /** Optional extra classes on the wrapper. */
  className?: string;
}

/**
 * One component, three variants. Take the illustration as a prop so
 * each surface can pick the glyph that fits — empty inbox uses
 * EmptyInboxIllustration, empty subscriptions uses NoSendersIllustration,
 * etc. Keeps the vocabulary consistent without proliferating
 * one-off components.
 */
export function EmptyState({
  variant,
  illustration,
  title,
  description,
  cta,
  secondaryAction,
  className,
}: Props) {
  return (
    <div
      role="status"
      data-testid="empty-state"
      data-variant={variant}
      className={[
        'mx-auto flex max-w-md flex-col items-center justify-center px-6 py-12 text-center text-[color:var(--n-700)]',
        className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div className="mb-5 text-[color:var(--text-muted)]">{illustration}</div>
      <h2 className="text-base font-semibold text-[color:var(--n-900)]">{title}</h2>
      {description ? (
        <p className="mt-1 max-w-sm text-sm text-[color:var(--text-muted)]">{description}</p>
      ) : null}
      {cta || secondaryAction ? (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          {cta}
          {secondaryAction}
        </div>
      ) : null}
    </div>
  );
}
