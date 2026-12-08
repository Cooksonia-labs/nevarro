import { Link, useParams } from 'react-router-dom';
import { usePublicShare } from '@nevarro/hooks';
import { ApiError } from '@nevarro/api-client';
import { ErrorState, LoadingState, NotFound, Skeleton, Wordmark } from '@nevarro/ui';
import { BetaChip } from '../components/BetaChip';
import { IssueBody } from '../components/IssueBody';
import { ShareReaderBar } from '../components/public/ShareReaderBar';

/**
 * Public share view. Polished reading view at the top, an
 * unintrusive bottom-anchored "Read it your way — try Nevarro" bar
 * underneath. The bar lives in the normal flow, never sticks; the
 * read is the point.
 */
export function ShareViewPage() {
  const { token } = useParams<{ token: string }>();
  const query = usePublicShare(token);

  if (query.isLoading) {
    return (
      <main className="mx-auto max-w-3xl p-6">
        <LoadingState ariaLabel="Loading shared issue">
          <Skeleton width="60%" height={20} />
          <Skeleton width="40%" height={12} />
          <Skeleton height={240} className="mt-3" />
        </LoadingState>
      </main>
    );
  }

  if (query.error) {
    const isExpired = query.error instanceof ApiError && query.error.status === 410;
    const isMissing = query.error instanceof ApiError && query.error.status === 404;
    const getCta = (
      <Link
        to="/signup"
        className="rounded border border-[color:var(--n-300)] bg-[color:var(--n-50)] px-3 py-1.5 text-sm font-medium text-[color:var(--n-900)] hover:bg-[color:var(--n-100)]"
      >
        Get Nevarro
      </Link>
    );
    return (
      <main className="mx-auto flex min-h-screen max-w-2xl items-center justify-center p-6">
        {isMissing || isExpired ? (
          <NotFound
            title={isExpired ? 'This link has expired.' : "This link doesn't exist."}
            description={
              isExpired
                ? 'The sender can generate a new link if they still want to share this issue.'
                : 'Double-check the URL or ask the sender to resend it.'
            }
            cta={getCta}
          />
        ) : (
          <ErrorState description="Try again in a moment. We logged it on our side." cta={getCta} />
        )}
      </main>
    );
  }

  const data = query.data;
  if (!data) return null;

  return (
    <div className="flex min-h-screen flex-col bg-[color:var(--n-50)] text-[color:var(--n-900)]">
      <header className="border-b border-[color:var(--n-200)] bg-[color:var(--n-50)] print:border-b print:border-[color:var(--n-300)]">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-6 py-3">
          {/* Chip outside the link so it doesn't join the mark's accessible
              name. `print:hidden` moves to the wrapper — a shared edition
              prints as the article, not as Nevarro chrome. */}
          <div className="flex items-center gap-2 print:hidden">
            <Link
              to="/"
              aria-label="Nevarro home"
              className="flex items-center text-[color:var(--n-700)] hover:text-[color:var(--n-900)]"
            >
              <Wordmark size={18} />
            </Link>
            <BetaChip />
          </div>
          <Link
            to="/signup"
            className="shrink-0 rounded bg-[color:var(--accent)] px-3 py-1.5 text-xs font-medium text-[color:var(--n-50)] hover:opacity-95 print:hidden"
          >
            Get Nevarro
          </Link>
        </div>
      </header>

      <article className="mx-auto w-full max-w-3xl px-6 py-8">
        <header className="mb-6 border-b border-[color:var(--n-200)] pb-4">
          <h1 className="text-balance text-2xl font-semibold tracking-tight text-[color:var(--n-900)] sm:text-3xl">
            {data.subject}
          </h1>
          <p className="mt-2 text-xs text-[color:var(--text-muted)]">
            <span className="font-medium text-[color:var(--n-700)]">{data.sender.fromName}</span>{' '}
            <span aria-hidden>·</span> {new Date(data.receivedAt).toLocaleDateString()}
          </p>
        </header>

        <IssueBody html={data.htmlBody} title={data.subject} className="w-full" />
      </article>

      <div className="mt-auto">
        <ShareReaderBar />
      </div>
    </div>
  );
}
