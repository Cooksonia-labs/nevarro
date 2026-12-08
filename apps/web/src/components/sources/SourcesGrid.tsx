import { useState } from 'react';
import { LoadingState, NoSendersIllustration, EmptyState } from '@nevarro/ui';
import {
  useAckSourceVerification,
  useSourceSubscription,
  useSources,
  useSubscribeToSource,
} from '@nevarro/hooks';
import type { NewsletterSourceDto } from '@nevarro/api-client';
import { NewsletterLogo } from '../inbox/NewsletterLogo';
import { triggerSubscribeDelight } from '../../lib/delight/subscribe-delight';
import { useToast } from '../../lib/toast';
import { SubscriptionStatusModal } from './SubscriptionStatusModal';

/**
 * The source catalogue — publications you can follow in one click.
 *
 * Distinct from the "For you" board above it: those are senders the taste model
 * surfaced from what you already read, while these are catalogued publications
 * with real provisioning behind them (feed discovery, publisher signup, and an
 * honest verification handoff when a human has to finish the job).
 *
 * `SourceCard` is deliberately its own component rather than a unification of
 * `RecTile` and `DiscoverCard`. Those two carry different data and different
 * affordances, and folding all three together is a refactor that would move the
 * visual baselines for no behavioural gain.
 */
export function SourcesGrid() {
  // `excludeSubscribed` is done server-side, in the `where`. Filtering the page
  // here instead would fight the keyset cursor: the API would keep returning
  // publications the reader already has, and this grid would render short pages.
  const sourcesQuery = useSources({ limit: 24, excludeSubscribed: true });
  const subscribe = useSubscribeToSource();
  const ackVerification = useAckSourceVerification();
  const { showToast } = useToast();

  const [modalSource, setModalSource] = useState<NewsletterSourceDto | null>(null);
  /**
   * The status comes from the query, not from local state.
   *
   * It used to be a `useState` written in three places, which left
   * `useSourceSubscription` with zero consumers — the hook was defined,
   * correct, and never called, so nothing ever polled. A reader who completed a
   * handoff in the publisher's tab came back to "Waiting on the publisher" and
   * stayed there until a full page reload, however long the edition took.
   *
   * Both mutations already `setQueryData` into this exact key, so the cache was
   * always current — this component was simply reading somewhere else. Nothing
   * extra is fetched on the happy path: the subscribe response still seeds the
   * cache and renders immediately.
   */
  const subscriptionQuery = useSourceSubscription(modalSource?.id ?? null, {
    enabled: modalSource !== null,
  });
  const status = subscriptionQuery.data ?? null;
  /**
   * Hidden optimistically, so the card leaves the grid on the click rather than
   * on the refetch. The server drops it too (`excludeSubscribed`), but that
   * takes a round trip and this surface is supposed to be things you *don't*
   * have. Restored on failure.
   */
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set());

  // `source.subscribed` is still honoured: the server-side exclusion is the
  // rule, and this is the belt for a page that was cached before it applied.
  const sources = (sourcesQuery.data?.items ?? []).filter(
    (s) => !s.subscribed && !hiddenIds.has(s.id),
  );

  function onSubscribe(source: NewsletterSourceDto, origin?: { x: number; y: number }) {
    setModalSource(source);
    setHiddenIds((prev) => new Set(prev).add(source.id));
    triggerSubscribeDelight(origin);

    subscribe.mutate(
      { sourceId: source.id },
      {
        onSuccess: (next) => {
          if (next.provisionState === 'ACTIVE') {
            showToast({ variant: 'success', message: `Subscribed to ${source.name}` });
          }
        },
        onError: () => {
          setHiddenIds((prev) => {
            const rolled = new Set(prev);
            rolled.delete(source.id);
            return rolled;
          });
          setModalSource(null);
          showToast({ variant: 'error', message: 'Couldn’t subscribe. Please try again.' });
        },
      },
    );
  }

  /**
   * "Continue" hands the user to the publisher and records the handoff. Both
   * happen: opening the tab without recording would lose the fact that we're
   * waiting on them, and recording without opening would strand the user.
   */
  function onContinue() {
    const handoffUrl = status?.verificationUrl ?? status?.publisherSignupUrl ?? null;
    if (!modalSource || !handoffUrl) return;

    // Put the alias on the clipboard *before* the tab opens, so the reader
    // arrives at the publisher's form able to paste rather than having to come
    // back for it. Fire-and-forget and deliberately unguarded: the address is
    // also rendered inline with its own copy button, so a clipboard permission
    // refusal costs nothing. Failing the handoff over it would be absurd.
    if (status?.ingestAddress) {
      void navigator.clipboard?.writeText?.(status.ingestAddress).catch(() => {});
    }

    window.open(handoffUrl, '_blank', 'noopener,noreferrer');
    // No `onSuccess` needed: the mutation seeds the very cache entry this
    // component now reads.
    ackVerification.mutate(modalSource.id);
  }

  if (sourcesQuery.isLoading) {
    return <LoadingState ariaLabel="Loading sources" />;
  }

  if (sourcesQuery.isError) {
    return (
      <EmptyState
        variant="first-run"
        illustration={<NoSendersIllustration />}
        title="Couldn’t load sources"
        description="Reload to try again."
        cta={
          <button
            type="button"
            onClick={() => sourcesQuery.refetch()}
            className="inline-flex rounded-md border border-[color:var(--n-300)] px-4 py-2 text-sm font-medium text-[color:var(--n-900)] hover:bg-[color:var(--n-100)]"
          >
            Try again
          </button>
        }
      />
    );
  }

  // An empty grid renders nothing — no catalogue yet is a normal early state,
  // and so is "you already follow all of it". The **modal still renders**: the
  // grid empties the instant the last card is hidden, and an early return here
  // would unmount the status modal on the very click that opened it.
  return (
    <>
      {sources.length > 0 ? (
        <section className="mb-11" data-testid="sources-grid">
          <h2 className="mb-1 text-lg font-semibold tracking-tight text-[color:var(--n-900)]">
            Sources
          </h2>
          <p className="mb-4 text-sm text-[color:var(--text-muted)]">
            Newsletters, reports and briefings Nevarro can subscribe to and summarise for you.
          </p>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:items-start">
            {sources.map((source) => (
              <SourceCard
                key={source.id}
                source={source}
                pending={subscribe.isPending && modalSource?.id === source.id}
                onSubscribe={(origin) => onSubscribe(source, origin)}
              />
            ))}
          </div>
        </section>
      ) : null}

      <SubscriptionStatusModal
        open={modalSource !== null}
        onClose={() => setModalSource(null)}
        status={status}
        sourceName={modalSource?.name ?? ''}
        domain={modalSource?.domain ?? ''}
        onContinue={onContinue}
        onRetry={() => modalSource && onSubscribe(modalSource)}
        retrying={subscribe.isPending}
      />
    </>
  );
}

interface SourceCardProps {
  source: NewsletterSourceDto;
  pending: boolean;
  onSubscribe: (origin?: { x: number; y: number }) => void;
}

/** Only ever rendered for a publication the reader does *not* follow — hence no
 *  "Subscribed" state. Following one takes it out of the grid. */
function SourceCard({ source, pending, onSubscribe }: SourceCardProps) {
  return (
    <article
      data-testid={`source-card-${source.id}`}
      className="rounded-2xl border border-[color:var(--n-200)] bg-[color:var(--n-100)] p-5"
    >
      <div className="flex items-start gap-3">
        <NewsletterLogo domain={source.domain} name={source.name} size={36} />
        <div className="min-w-0 flex-1">
          {/* No hover "about" panel here: `NewsletterInfoCard` is built around a
              `DiscoverItem` + anchor ref, and the description is already on the
              card, so it would be machinery for no added information. */}
          <h3 className="truncate text-[15px] font-semibold text-[color:var(--n-900)]">
            {source.name}
          </h3>
          <p className="truncate text-[13px] text-[color:var(--text-muted)]">{source.domain}</p>
        </div>
      </div>

      {source.description && (
        <p className="mt-3 line-clamp-2 text-sm leading-relaxed text-[color:var(--n-700)]">
          {source.description}
        </p>
      )}

      <div className="mt-4 flex items-center gap-3">
        {source.category && (
          <span className="text-xs font-medium uppercase tracking-wide text-[color:var(--text-muted)]">
            {source.category}
          </span>
        )}

        <button
          type="button"
          disabled={pending}
          data-testid={`source-subscribe-${source.id}`}
          onClick={(e) => onSubscribe({ x: e.clientX, y: e.clientY })}
          className="ml-auto inline-flex items-center rounded-full bg-[color:var(--accent)] px-4 py-2 text-[13px] font-semibold text-[color:var(--n-50)] transition-opacity hover:opacity-90 disabled:opacity-60"
        >
          Subscribe
        </button>
      </div>
    </article>
  );
}
