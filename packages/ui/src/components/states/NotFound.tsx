import type { ReactNode } from 'react';
import { NotFoundIllustration } from '../../illustrations';

interface Props {
  title?: string;
  description?: string;
  /** Optional "Back to inbox" link. */
  cta?: ReactNode;
  className?: string;
}

/**
 * 404 surface. Used both by the catch-all router route and by
 * "share token unknown" style 404s inside resource pages.
 */
export function NotFound({ title, description, cta, className }: Props) {
  return (
    <div
      role="alert"
      data-testid="not-found"
      className={[
        'mx-auto flex max-w-md flex-col items-center justify-center px-6 py-12 text-center text-[color:var(--n-700)]',
        className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div className="mb-5 text-[color:var(--text-muted)]">
        <NotFoundIllustration />
      </div>
      <h2 className="text-base font-semibold text-[color:var(--n-900)]">
        {title ?? 'Page not found.'}
      </h2>
      <p className="mt-1 max-w-sm text-sm text-[color:var(--text-muted)]">
        {description ?? "The link you followed doesn't lead anywhere we recognise."}
      </p>
      {cta ? <div className="mt-5">{cta}</div> : null}
    </div>
  );
}
