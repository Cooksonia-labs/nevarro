import type { ReactNode } from 'react';
import { GenericErrorIllustration } from '../../illustrations';

interface Props {
  /** Short, calm headline. Default "Something went wrong." */
  title?: string;
  /** Optional caption — keep it human, not stack-trace-y. */
  description?: string;
  /** Optional retry button or "Reload" CTA. */
  cta?: ReactNode;
  /** Optional illustration override; falls back to GenericError. */
  illustration?: ReactNode;
  className?: string;
}

/**
 * Friendly fallback used by page error boundaries and async data
 * boundaries. Never surfaces the raw error — that goes to Sentry.
 */
export function ErrorState({ title, description, cta, illustration, className }: Props) {
  return (
    <div
      role="alert"
      data-testid="error-state"
      className={[
        'mx-auto flex max-w-md flex-col items-center justify-center px-6 py-12 text-center text-[color:var(--n-700)]',
        className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div className="mb-5 text-[color:var(--danger)]">
        {illustration ?? <GenericErrorIllustration />}
      </div>
      <h2 className="text-base font-semibold text-[color:var(--n-900)]">
        {title ?? 'Something went wrong.'}
      </h2>
      {description ? (
        <p className="mt-1 max-w-sm text-sm text-[color:var(--text-muted)]">{description}</p>
      ) : null}
      {cta ? <div className="mt-5">{cta}</div> : null}
    </div>
  );
}
