import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { byDomain } from '@nevarro/catalog';
import { EmptyState, HomeIcons, LoadingState, NoSendersIllustration } from '@nevarro/ui';
import {
  usePopularCreators,
  useRecommendationFeedback,
  useRecommendations,
  useSubscribe,
} from '@nevarro/hooks';
import type { Recommendation } from '@nevarro/api-client';
import { SpaceIntroButton } from './space-intros/SpaceIntroButton';
import { NewsletterDiscover } from '../inbox/NewsletterDiscover';
import { NewsletterInfoCard } from '../inbox/NewsletterInfoCard';
import { NewsletterLogo } from '../inbox/NewsletterLogo';
import { AddToStackDialog } from '../stacks/AddToStackDialog';
import { SourcesGrid } from '../sources/SourcesGrid';
import type { DiscoverItem } from '../../lib/discover/merge';
import { triggerSubscribeDelight } from '../../lib/delight/subscribe-delight';
import { useToast } from '../../lib/toast';
import { CreatorsRow } from '../discover/CreatorsRow';
import { SEARCH_BASE } from '../../lib/config';
import { publicationPath } from '../../lib/directory';
import { CheaperAlternatives } from './CheaperAlternatives';

/**
 * The Discover space — creators across the top, newsletters below.
 *
 * The **creators row** (`CreatorsRow`, fed by `GET /creators/popular`) leads,
 * because a reader recognises a person before they recognise a publication.
 * It scrolls left-to-right: browsing names is a sweep, not a list to work
 * through. Selecting one opens **their page** (`/creator/:id`). It used to
 * re-run their name as the catalog search instead, on the grounds that a
 * separate creator route would add no information — but `/creators/popular`
 * already returns a bio, socials, a website, recent posts and related creators
 * for every name in this row, none of which a search result can show.
 *
 * Below it, the **newsletters** you can subscribe to: recommendations from the
 * taste model (`useRecommendations`), each with the reason it surfaced and a
 * one-click Subscribe (the senders already exist, so it's a plain
 * `POST /subscriptions`), then the source registry and cheaper-alternatives strips.
 *
 * The creators row needs no query, which is why it could not exist before —
 * `/search` requires one, and the top of this space is a blank slate.
 */
export function DiscoverSpace() {
  const [searchOpen, setSearchOpen] = useState(false);
  // Pre-seeds the search box when the surface is opened from a creator card.
  const [searchSeed, setSearchSeed] = useState('');
  const creatorsQuery = usePopularCreators({ baseUrl: SEARCH_BASE });
  const recsQuery = useRecommendations();
  const feedback = useRecommendationFeedback();
  const subscribe = useSubscribe();
  const { showToast } = useToast();

  const items = recsQuery.data?.items ?? [];

  function onFeedback(rec: Recommendation, signal: 'UP' | 'DOWN') {
    feedback.mutate({ senderId: rec.senderId, signal });
    showToast({
      variant: signal === 'UP' ? 'success' : 'info',
      message: signal === 'UP' ? 'More like this' : 'Noted — fewer like this',
    });
  }

  function onSubscribe(rec: Recommendation, origin?: { x: number; y: number }) {
    // The tile is pulled from the board by `useSubscribe`'s optimistic update,
    // which also restores it if the request fails — so there is no local
    // "subscribed" state here any more, and nothing to roll back. The toast is
    // the confirmation; the fireworks fire at the button's last screen position,
    // which outlives the card. Delight is self-gated on the sound/motion prefs.
    triggerSubscribeDelight(origin);
    subscribe.mutate(
      { senderId: rec.senderId },
      {
        onSuccess: () =>
          showToast({ variant: 'success', message: `Subscribed to ${rec.sender.fromName}` }),
        onError: () =>
          showToast({ variant: 'error', message: 'Couldn’t subscribe. Please try again.' }),
      },
    );
  }

  function openSearch(seed = '') {
    setSearchSeed(seed);
    setSearchOpen(true);
  }

  if (searchOpen) {
    return (
      <div className="fixed inset-0 z-50 bg-[color:var(--n-50)]">
        <div className="mx-auto flex h-full max-w-3xl flex-col">
          <NewsletterDiscover
            onClose={() => setSearchOpen(false)}
            closeLabel="Done"
            starterSuggestions
            initialQuery={searchSeed}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[860px] px-6 pb-24 pt-10 sm:px-10">
      <header className="mb-9 flex flex-wrap items-center gap-4">
        <div>
          <div className="text-xs font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
            Discover
          </div>
          <h1 className="mt-1.5 text-3xl font-semibold tracking-tight text-[color:var(--n-900)]">
            For you
          </h1>
          <div className="mt-3.5">
            <SpaceIntroButton label="How Discover works" />
          </div>
        </div>
        <button
          type="button"
          onClick={() => openSearch()}
          className="ml-auto inline-flex items-center gap-2 rounded-full bg-[color:var(--accent)] px-4 py-2.5 text-[13px] font-semibold text-[color:var(--n-50)] transition-opacity hover:opacity-90"
        >
          <HomeIcons.Search size={15} strokeWidth={2} />
          Find newsletters
        </button>
      </header>

      {/* One rhythm for the whole space. The blocks used to carry their own
          `mb-*` (9, 4, 11), so the gaps between them depended on which branch
          rendered — an error state sat tight against the next block while a
          populated grid sat far from it. */}
      <div className="space-y-11">
        <CreatorsRow creators={creatorsQuery.data ?? []} loading={creatorsQuery.isLoading} />

        {/* The heading belongs to the section, not to the page. It used to sit
            outside, which both left it unassociated for a screen reader and
            printed "Newsletters for you" above an error message. */}
        <section aria-labelledby="discover-recs">
          <h2
            id="discover-recs"
            className="mb-4 text-[13px] font-bold uppercase tracking-wide text-[color:var(--text-muted)]"
          >
            Newsletters for you
          </h2>

          {recsQuery.isLoading ? (
            <LoadingState ariaLabel="Loading recommendations" />
          ) : recsQuery.isError ? (
            <EmptyState
              variant="first-run"
              illustration={<NoSendersIllustration />}
              title="Couldn’t load recommendations"
              description="Reload to try again."
              cta={
                <button
                  type="button"
                  onClick={() => recsQuery.refetch()}
                  className="inline-flex rounded-md border border-[color:var(--n-300)] px-4 py-2 text-sm font-medium text-[color:var(--n-900)] hover:bg-[color:var(--n-100)]"
                >
                  Try again
                </button>
              }
            />
          ) : items.length === 0 ? (
            <EmptyState
              variant="first-run"
              illustration={<NoSendersIllustration />}
              title="Nothing to recommend yet"
              description="Read a few issues and check back — recommendations come from what you actually open. Or search the catalog to add something now."
              cta={
                <button
                  type="button"
                  onClick={() => openSearch()}
                  className="inline-flex rounded-md bg-[color:var(--accent)] px-4 py-2 text-sm font-medium text-[color:var(--n-50)] hover:opacity-90"
                >
                  Find newsletters →
                </button>
              }
            />
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:items-start">
              {items.map((rec) => (
                <RecTile
                  key={rec.senderId}
                  rec={rec}
                  pending={feedback.isPending}
                  onFeedback={(signal) => onFeedback(rec, signal)}
                  onSubscribe={(origin) => onSubscribe(rec, origin)}
                />
              ))}
            </div>
          )}
        </section>

        <SourcesGrid />

        <CheaperAlternatives />
      </div>
    </div>
  );
}

interface Reason {
  label: string;
  tone: string;
}

/**
 * Why this sender surfaced, from whichever score component dominates.
 *
 * **This ladder has a twin**: `apps/api/src/services/recommendations/reason.ts`
 * renders the same precedence as prose for the daily digest footer, so a reader
 * who meets the same newsletter here and in their email is told the same thing.
 * They cannot share an implementation — `apps/api` does not depend on
 * `@nevarro/api-client` — so if you change the order here, change it there. Both
 * sides pin the exact labels in tests.
 */
function reasonFor(rec: Recommendation): Reason {
  if (rec.isEditorial) return { label: 'Editorial pick', tone: 'var(--success)' };
  const { cf, content, editorial, popularity } = rec.components;
  if (editorial > cf && editorial > content)
    return { label: 'Editorial pick', tone: 'var(--success)' };
  // Cold-start backfill: no algorithmic/editorial signal, surfaced by popularity.
  if (popularity > 0 && cf === 0 && editorial === 0) {
    return content > 0
      ? { label: 'Popular in your topics', tone: 'var(--accent)' }
      : { label: 'Popular right now', tone: 'var(--accent)' };
  }
  if (content >= cf) return { label: 'Matches your topics', tone: 'var(--accent)' };
  return { label: 'Because of what you read', tone: 'var(--accent)' };
}

/**
 * Adapt a recommendation to the `DiscoverItem` shape the shared "about this
 * newsletter" hover card reads. Recommendations carry less than a catalog
 * result (no signup URL / readership / plans), but the card degrades
 * gracefully — it falls back to the name + category and lazily enriches from
 * the free Wikipedia lookup keyed on domain + name.
 */
function infoItemFor(rec: Recommendation): DiscoverItem {
  return {
    id: rec.senderId,
    name: rec.sender.fromName,
    domain: rec.sender.domain,
    description: rec.editorialBlurb ?? '',
    source: 'catalog',
    signupUrl: '',
    subscribed: false,
    paid: false,
    plans: [],
    ...(rec.sender.category ? { category: rec.sender.category } : {}),
  };
}

/**
 * A recommendation's name, linked to its page when we publish one.
 *
 * The hover panel this tile already mounts now carries a "Full overview" link,
 * so the tile would reach the page either way — but the name is where a reader
 * looks first, and a title that is a link on one discovery surface and dead text
 * on the other is the kind of drift `DiscoverCard`'s own header warns about.
 */
function RecName({ rec }: { rec: Recommendation }) {
  const publication = byDomain(rec.sender.domain, { name: rec.sender.fromName });
  const className = 'min-w-0 truncate font-serif text-lg font-semibold text-[color:var(--n-900)]';
  if (!publication) return <h3 className={className}>{rec.sender.fromName}</h3>;
  return (
    <h3 className={className}>
      <Link
        to={publicationPath(publication.slug)}
        data-testid={`rec-overview-${rec.senderId}`}
        className="hover:underline"
      >
        {rec.sender.fromName}
      </Link>
    </h3>
  );
}

function RecTile({
  rec,
  pending,
  onFeedback,
  onSubscribe,
}: {
  rec: Recommendation;
  pending: boolean;
  onFeedback: (signal: 'UP' | 'DOWN') => void;
  /** `origin` is the clicked button's screen centre — launches the fireworks there. */
  onSubscribe: (origin?: { x: number; y: number }) => void;
}) {
  const reason = reasonFor(rec);
  const meta = rec.sender.category ?? rec.sender.domain;
  // Hovering/tapping anywhere on the tile opens the "about this newsletter"
  // panel; the panel anchors to this element (same behaviour as the discover
  // engine's result card).
  const cardRef = useRef<HTMLElement>(null);
  const [addOpen, setAddOpen] = useState(false);

  return (
    <article
      ref={cardRef}
      className="flex flex-col rounded-2xl border border-[color:var(--n-200)] bg-[color:var(--n-100)] p-5"
    >
      <div className="mb-3">
        <span
          className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold"
          style={{
            backgroundColor: `color-mix(in srgb, ${reason.tone} 13%, transparent)`,
            color: reason.tone,
          }}
        >
          <HomeIcons.Sparkles size={12} strokeWidth={2} />
          {reason.label}
        </span>
      </div>

      <div className="flex items-center gap-3">
        <NewsletterLogo domain={rec.sender.domain} name={rec.sender.fromName} size={40} />
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <RecName rec={rec} />
            <NewsletterInfoCard item={infoItemFor(rec)} anchorRef={cardRef} />
          </div>
          {meta ? (
            <div className="truncate text-xs text-[color:var(--text-muted)]">{meta}</div>
          ) : null}
        </div>
      </div>

      {rec.editorialBlurb ? (
        <p className="mt-3 text-sm leading-relaxed text-[color:var(--n-700)]">
          {rec.editorialBlurb}
        </p>
      ) : null}

      <div className="flex flex-col gap-2 pt-4">
        {/* No "Subscribed" state: a subscribed newsletter leaves this board
            rather than sitting on it wearing a tick. */}
        <button
          type="button"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            onSubscribe({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
          }}
          data-testid={`rec-subscribe-${rec.senderId}`}
          className="inline-flex items-center justify-center rounded-lg bg-[color:var(--accent)] px-3 py-2 text-sm font-semibold text-[color:var(--n-50)] transition-opacity hover:opacity-90"
        >
          Subscribe
        </button>
        <div className="flex items-center gap-2">
          <FeedbackButton
            label="More like this"
            disabled={pending}
            onClick={() => onFeedback('UP')}
          >
            <HomeIcons.ThumbsUp size={14} strokeWidth={1.8} />
            More like this
          </FeedbackButton>
          <FeedbackButton label="Not for me" disabled={pending} onClick={() => onFeedback('DOWN')}>
            <HomeIcons.ThumbsDown size={14} strokeWidth={1.8} />
            Not for me
          </FeedbackButton>
        </div>
        <button
          type="button"
          onClick={() => setAddOpen(true)}
          data-testid={`rec-add-to-stack-${rec.senderId}`}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[color:var(--n-300)] px-3 py-2 text-sm font-semibold text-[color:var(--n-700)] transition-colors hover:bg-[color:var(--n-200)] hover:text-[color:var(--n-900)]"
        >
          <HomeIcons.Plus size={14} strokeWidth={2} />
          Add to stack
        </button>
      </div>

      <AddToStackDialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        newsletter={{
          domain: rec.sender.domain,
          name: rec.sender.fromName,
          senderId: rec.senderId,
          ...(rec.sender.category ? { category: rec.sender.category } : {}),
          ...(rec.editorialBlurb ? { description: rec.editorialBlurb } : {}),
        }}
      />
    </article>
  );
}

function FeedbackButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex items-center gap-1.5 rounded-lg border border-[color:var(--n-300)] px-3 py-1.5 text-xs font-semibold text-[color:var(--n-700)] transition-colors hover:bg-[color:var(--n-200)] hover:text-[color:var(--n-900)] disabled:opacity-50"
    >
      {children}
    </button>
  );
}
