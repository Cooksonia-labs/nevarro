import { Link } from 'react-router-dom';
import { useRecommendationFeedback, useRecommendations } from '@nevarro/hooks';
import type { Recommendation } from '@nevarro/api-client';
import {
  EmptyState,
  ErrorState,
  HomeIcons,
  LoadingState,
  NoSendersIllustration,
  Skeleton,
} from '@nevarro/ui';
import { useDocumentTitle } from '../lib/page-meta';

export function RecommendationsPage() {
  useDocumentTitle('Discover');
  const recsQuery = useRecommendations();
  const feedback = useRecommendationFeedback();

  if (recsQuery.error) {
    return (
      <main className="mx-auto max-w-2xl p-6">
        <ErrorState
          title="Couldn't load recommendations."
          description="Reload to try again."
          cta={
            <button
              type="button"
              onClick={() => recsQuery.refetch()}
              className="rounded border border-[color:var(--n-300)] bg-[color:var(--n-50)] px-3 py-1.5 text-sm font-medium text-[color:var(--n-900)] hover:bg-[color:var(--n-100)]"
            >
              Try again
            </button>
          }
        />
      </main>
    );
  }

  const items = recsQuery.data?.items ?? [];

  return (
    <main className="mx-auto max-w-2xl p-6">
      <header className="mb-6 flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">Discover newsletters</h1>
        <Link
          to="/home?space=discover"
          className="text-sm text-[color:var(--text-muted)] hover:underline"
        >
          Back to Home
        </Link>
      </header>

      {recsQuery.isLoading ? (
        <LoadingState ariaLabel="Loading recommendations">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="flex items-center gap-3 rounded-md border border-[color:var(--n-200)] p-3"
            >
              <Skeleton width={40} height={40} className="!rounded-full" />
              <div className="flex flex-1 flex-col gap-1.5">
                <Skeleton width="60%" height={14} />
                <Skeleton width="80%" height={10} />
              </div>
            </div>
          ))}
        </LoadingState>
      ) : items.length === 0 ? (
        <EmptyState
          variant="first-run"
          illustration={<NoSendersIllustration />}
          title="Nothing to recommend yet."
          description="Read a few issues and check back tomorrow — we use your reading signal to suggest senders you'll actually open."
        />
      ) : (
        <ul className="space-y-3">
          {items.map((rec) => (
            <li key={rec.senderId}>
              <RecommendationCard
                rec={rec}
                onFeedback={(signal) => feedback.mutate({ senderId: rec.senderId, signal })}
                pending={feedback.isPending}
              />
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}

interface CardProps {
  rec: Recommendation;
  onFeedback: (signal: 'UP' | 'DOWN') => void;
  pending: boolean;
}

function RecommendationCard({ rec, onFeedback, pending }: CardProps) {
  return (
    <article className="rounded-lg border border-neutral-200 bg-neutral-50 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-base font-medium">{rec.sender.fromName}</h2>
            {rec.isEditorial && (
              <span className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
                Editor&apos;s pick
              </span>
            )}
          </div>
          <p className="truncate text-sm text-muted">{rec.sender.fromEmail}</p>
          {rec.editorialBlurb && (
            <p className="mt-2 text-sm text-neutral-700">{rec.editorialBlurb}</p>
          )}
        </div>
        <div className="flex shrink-0 gap-1">
          <button
            type="button"
            disabled={pending}
            onClick={() => onFeedback('UP')}
            className="rounded-md border border-neutral-200 px-2 py-1 text-sm hover:bg-neutral-100 disabled:opacity-50 dark:hover:bg-neutral-800"
            aria-label={`More like ${rec.sender.fromName}`}
          >
            <HomeIcons.ThumbsUp size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => onFeedback('DOWN')}
            className="rounded-md border border-neutral-200 px-2 py-1 text-sm hover:bg-neutral-100 disabled:opacity-50 dark:hover:bg-neutral-800"
            aria-label={`Less like ${rec.sender.fromName}`}
          >
            <HomeIcons.ThumbsDown size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
    </article>
  );
}
