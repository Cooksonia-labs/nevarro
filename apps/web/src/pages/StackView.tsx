import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth, usePublicStack, useSubscribeToPublicStack } from '@nevarro/hooks';
import { ApiError } from '@nevarro/api-client';
import { ErrorState, HomeIcons, LoadingState, NotFound, Skeleton, Wordmark } from '@nevarro/ui';
import { BetaChip } from '../components/BetaChip';
import { NewsletterLogo } from '../components/inbox/NewsletterLogo';
import { ShareReaderBar } from '../components/public/ShareReaderBar';
import { useToast } from '../lib/toast';
import { storePendingStack } from '../lib/stacks/pending-stack';

/**
 * Public shared-stack page. Anyone with the link sees the curated list; the
 * primary CTA subscribes to the whole set — one tap when signed in, a signup
 * hand-off (which completes the subscribe) when not. A private/unknown token
 * renders the branded not-found. Mirrors the public ShareView.
 */
export function StackViewPage() {
  const { token } = useParams<{ token: string }>();
  const query = usePublicStack(token);
  const { user } = useAuth();
  const subscribe = useSubscribeToPublicStack(token ?? '');
  const { showToast } = useToast();
  const navigate = useNavigate();

  if (query.isLoading) {
    return (
      <main className="mx-auto max-w-2xl p-6">
        <LoadingState ariaLabel="Loading stack">
          <Skeleton width="55%" height={24} />
          <Skeleton width="35%" height={12} />
          <Skeleton height={180} className="mt-3" />
        </LoadingState>
      </main>
    );
  }

  if (query.error) {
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
        {isMissing ? (
          <NotFound
            title="This stack isn’t available."
            description="It may be private, or the link is wrong. Ask whoever shared it to resend."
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

  const curator = data.curator.username
    ? `@${data.curator.username}`
    : (data.curator.displayName ?? null);

  function onSubscribe() {
    if (!user) {
      // Hand off to signup, which finishes the subscribe with the new session.
      if (token) storePendingStack(token);
      navigate(`/signup?stack=${encodeURIComponent(token ?? '')}`);
      return;
    }
    subscribe.mutate(undefined, {
      onSuccess: (res) => {
        showToast({
          variant: 'success',
          message:
            res.subscribed === res.total
              ? `Subscribed to all ${res.total} newsletters`
              : `Subscribed to ${res.subscribed} of ${res.total} newsletters`,
        });
        navigate('/home');
      },
      onError: () =>
        showToast({ variant: 'error', message: 'Couldn’t subscribe. Please try again.' }),
    });
  }

  return (
    <div className="flex min-h-screen flex-col bg-[color:var(--n-50)] text-[color:var(--n-900)]">
      <header className="border-b border-[color:var(--n-200)] bg-[color:var(--n-50)]">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-6 py-3">
          {/* Chip outside the link so it doesn't join the mark's accessible name. */}
          <div className="flex items-center gap-2">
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
            className="shrink-0 rounded bg-[color:var(--accent)] px-3 py-1.5 text-xs font-medium text-[color:var(--n-50)] hover:opacity-95"
          >
            Get Nevarro
          </Link>
        </div>
      </header>

      <main className="mx-auto w-full max-w-2xl flex-1 px-6 py-10">
        <div className="flex items-start gap-4">
          <span
            className="grid h-16 w-16 shrink-0 place-items-center rounded-2xl bg-[color:var(--n-200)] text-4xl"
            aria-hidden
          >
            {data.coverEmoji || <HomeIcons.Layers size={30} aria-hidden="true" />}
          </span>
          <div className="min-w-0">
            <div className="text-xs font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
              Newsletter stack
            </div>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[color:var(--n-900)] sm:text-3xl">
              {data.title}
            </h1>
            {data.description ? (
              <p className="mt-1.5 text-sm text-[color:var(--text-muted)]">{data.description}</p>
            ) : null}
            <p className="mt-1 text-xs text-[color:var(--text-muted)]">
              {data.itemCount} {data.itemCount === 1 ? 'newsletter' : 'newsletters'}
              {curator ? (
                <>
                  {' · '}
                  <span className="font-medium text-[color:var(--n-700)]">by {curator}</span>
                </>
              ) : null}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onSubscribe}
          disabled={data.itemCount === 0 || subscribe.isPending}
          data-testid="public-subscribe-all"
          className="mt-6 inline-flex items-center gap-2 rounded-full bg-[color:var(--accent)] px-5 py-3 text-sm font-semibold text-[color:var(--n-50)] transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          {user ? 'Subscribe to all' : 'Get Nevarro to subscribe'}
        </button>

        <ul className="mt-8 flex flex-col gap-2">
          {data.items.map((item) => (
            <li
              key={item.domain}
              className="flex items-start gap-3 rounded-2xl border border-[color:var(--n-200)] bg-[color:var(--n-100)] p-3.5"
            >
              <NewsletterLogo domain={item.domain} name={item.name} size={40} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold text-[color:var(--n-900)]">
                  {item.name}
                </div>
                {item.category ? (
                  <div className="truncate text-xs text-[color:var(--text-muted)]">
                    {item.category}
                  </div>
                ) : null}
                {item.note ? (
                  <p className="mt-1 text-xs italic text-[color:var(--n-700)]">“{item.note}”</p>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      </main>

      <div className="mt-auto">
        <ShareReaderBar />
      </div>
    </div>
  );
}
