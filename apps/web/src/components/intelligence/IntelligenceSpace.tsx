import { EmptyState, ErrorState, LoadingState, NoDataIllustration } from '@nevarro/ui';
import { useIntelligenceFeed } from '@nevarro/hooks';
import type { SpaceId } from '../home/spaces';
import { SpaceIntroButton } from '../home/space-intros/SpaceIntroButton';
import { IntelligenceCard } from './IntelligenceCard';

export interface IntelligenceSpaceProps {
  onOpenReader: (issueId: string) => void;
  onOpenSpace: (id: SpaceId) => void;
}

/**
 * Today's intelligence — what the editions you subscribe to actually said,
 * ranked by how much they matter rather than by when they arrived.
 *
 * Three empty-ish states, deliberately distinct: the pipeline being switched off
 * is not the same as having nothing to show, and neither is an error. The feed
 * endpoint returns `configured: false` rather than a 503 precisely so this space
 * can say which is true instead of rendering a broken page.
 */
export function IntelligenceSpace({ onOpenReader, onOpenSpace }: IntelligenceSpaceProps) {
  const feed = useIntelligenceFeed({ limit: 20 });

  // Prefer the grouped view. `items` is the fallback for the window where a
  // newer bundle is talking to an API that predates grouping — web and api are
  // separate Railway services, so that overlap is real, and one card per
  // edition is better than an empty feed.
  const items = feed.data?.items ?? [];
  const stories = feed.data?.stories ?? items.map((lead) => ({ lead, alsoIn: [], senderCount: 1 }));
  const configured = feed.data?.configured ?? true;
  const windowHours = feed.data?.windowHours ?? 36;

  return (
    <div className="mx-auto max-w-[860px] px-6 pb-24 pt-10 sm:px-10">
      <header className="mb-9">
        <div className="text-xs font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
          Intelligence
        </div>
        <h1 className="mt-1.5 text-3xl font-semibold tracking-tight text-[color:var(--n-900)]">
          Today’s intelligence
        </h1>
        {stories.length > 0 && (
          <p className="mt-2 text-sm text-[color:var(--text-muted)]">
            {stories.length} {stories.length === 1 ? 'story' : 'stories'}, most important first.
          </p>
        )}
        <div className="mt-3.5">
          <SpaceIntroButton label="How Intelligence works" />
        </div>
      </header>

      {feed.isLoading ? (
        <LoadingState ariaLabel="Loading today’s intelligence" />
      ) : feed.isError ? (
        <ErrorState
          title="Couldn’t load your intelligence feed"
          description="Something went wrong on our side."
          cta={
            <button
              type="button"
              onClick={() => void feed.refetch()}
              data-testid="intelligence-retry"
              className="inline-flex rounded-md border border-[color:var(--n-300)] px-4 py-2 text-sm font-medium text-[color:var(--n-900)] hover:bg-[color:var(--n-100)]"
            >
              Try again
            </button>
          }
        />
      ) : !configured ? (
        // "Warming up" implied something was in progress. Nothing is: with no
        // AI credential the insights worker is never even constructed, so no
        // summary will ever appear here however long the user waits. Saying so
        // is the difference between a feature that is off and one that is broken.
        <EmptyState
          variant="terminal"
          illustration={<NoDataIllustration />}
          title="Intelligence isn’t switched on yet"
          description="When it is, Nevarro will summarise each edition as it arrives — what happened, what matters, and what’s worth doing. Until then nothing is being generated, so there’s nothing waiting here."
        />
      ) : stories.length === 0 ? (
        <EmptyState
          variant="first-run"
          illustration={<NoDataIllustration />}
          title="Nothing yet today"
          description={`This covers editions from the last ${windowHours} hours, and none have arrived in that window. New summaries appear here as editions land.`}
          cta={
            <button
              type="button"
              onClick={() => onOpenSpace('discover')}
              className="inline-flex rounded-md bg-[color:var(--accent)] px-4 py-2 text-sm font-medium text-[color:var(--n-50)] hover:opacity-90"
            >
              Find newsletters →
            </button>
          }
        />
      ) : (
        <section className="space-y-3" data-testid="intelligence-feed">
          {stories.map((story) => (
            <IntelligenceCard key={story.lead.issueId} story={story} onOpenReader={onOpenReader} />
          ))}
        </section>
      )}
    </div>
  );
}
