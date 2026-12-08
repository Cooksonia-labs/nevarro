import type { ReactNode } from 'react';
import { OfflineIllustration } from '../../illustrations';

interface Props {
  title?: string;
  description?: string;
  /** Optional "Try again" CTA. */
  cta?: ReactNode;
  className?: string;
}

/**
 * Full-page offline fallback. The slim top banner from
 * `OfflineBanner` is the *ambient* affordance; this is what
 * a content-load surface shows when the request fails because
 * the user is offline.
 */
export function NoConnection({ title, description, cta, className }: Props) {
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="no-connection"
      className={[
        'mx-auto flex max-w-md flex-col items-center justify-center px-6 py-12 text-center text-[color:var(--n-700)]',
        className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div className="mb-5 text-[color:var(--text-muted)]">
        <OfflineIllustration />
      </div>
      <h2 className="text-base font-semibold text-[color:var(--n-900)]">
        {title ?? "You're offline"}
      </h2>
      <p className="mt-1 max-w-sm text-sm text-[color:var(--text-muted)]">
        {description ?? "We'll catch up as soon as you're back online."}
      </p>
      {cta ? <div className="mt-5">{cta}</div> : null}
    </div>
  );
}
