import { useMemo, useState } from 'react';
import {
  useCatalogSubscriptions,
  useCreateAlertFollow,
  useDiscoveryNotifications,
  useNewsletterSearch,
  useRequestNewsletter,
  useWebNewsletterSearch,
} from '@nevarro/hooks';
import {
  EmptyState,
  ErrorState,
  HomeIcons,
  LoadingState,
  NoSendersIllustration,
  Skeleton,
} from '@nevarro/ui';
import { useDebouncedValue } from '../../lib/use-debounced-value';

import { mergeDiscoverResults } from '../../lib/discover/merge';
import { SUGGESTED_SEARCHES } from '../../lib/discover/suggested-searches';
import { DiscoverAlerts } from './DiscoverAlerts';
import { EntityResults } from './EntityResults';
import { OnboardingSuggestions } from '../onboarding/OnboardingSuggestions';
import { PaidNewsletterPortal } from './PaidNewsletterPortal';
import { DiscoverCard } from '../discover/DiscoverCard';
import { useDiscoverSubscribe } from '../../lib/discover/use-discover-subscribe';
import { SEARCH_BASE } from '../../lib/config';
import { useToast } from '../../lib/toast';

export interface NewsletterDiscoverProps {
  onClose: () => void;
  /** Label for the dismiss button. Defaults to "Done"; onboarding passes
   *  "Open my inbox" since the same surface doubles as first-run. */
  closeLabel?: string;
  /** First-run only: show a "Popular to start" one-tap suggestion block in the
   *  empty (no-query) state instead of the generic prompt. */
  starterSuggestions?: boolean;
  /** Seed the search box — Discover's creators row opens this surface already
   *  searching the creator's name, since their publications are what the search
   *  returns anyway. Only the initial value; the user owns the box after that. */
  initialQuery?: string;
}

/**
 * The "Add new" discovery surface — a Google-style search served by the Python
 * search service. Curated-catalog newsletters and live open-web results are
 * merged into ONE seamless list: same card, one relevance ranking, deduped by
 * domain, and all one-click subscribable — no separate "from the web" section.
 */
export function NewsletterDiscover({
  onClose,
  closeLabel = 'Done',
  starterSuggestions = false,
  initialQuery = '',
}: NewsletterDiscoverProps) {
  const [input, setInput] = useState(initialQuery);
  const [view, setView] = useState<'search' | 'alerts'>('search');
  // A paid newsletter whose payment portal is open (null = closed).
  const query = useDebouncedValue(input, 250);
  const { showToast } = useToast();
  const { data: notif } = useDiscoveryNotifications({ baseUrl: SEARCH_BASE });
  const createAlert = useCreateAlertFollow({ baseUrl: SEARCH_BASE });
  const requestNewsletter = useRequestNewsletter();
  // Queries the user has asked us to carry, so the CTA can flip to a thank-you.
  const [requested, setRequested] = useState<Set<string>>(new Set());
  const {
    data: results,
    isLoading,
    isError,
    refetch,
  } = useNewsletterSearch(query, { baseUrl: SEARCH_BASE });
  // Unsubscribe still goes straight to the search service — only the subscribe
  // moved behind the Node API. Narrowing the diff to the thing that drifted.
  const {
    subscribe: handleSubscribe,
    unsubscribe: handleUnsubscribe,
    pendingId,
    portalItem,
    confirmPaid: handleConfirmPaid,
    closePortal,
  } = useDiscoverSubscribe();
  // Live web results are merged into the same list as the catalog. The web call
  // is its own (slower) query so the catalog stays instant per keystroke; its
  // hits merge in once they arrive.
  const { data: webData, isFetching: webFetching } = useWebNewsletterSearch(query, {
    baseUrl: SEARCH_BASE,
  });
  // Subscriptions (catalog + web) so a web result still shows "Subscribed".
  const { data: subscriptions } = useCatalogSubscriptions({ baseUrl: SEARCH_BASE });

  // The live web provider couldn't be reached (vs. a genuine no-match) — say so
  // honestly rather than silently showing nothing from the web.
  const webUnavailable = webData?.configured === true && webData.status === 'unavailable';

  const subscribedIds = useMemo(
    () => new Set((subscriptions ?? []).map((s) => s.id)),
    [subscriptions],
  );
  const items = useMemo(() => {
    const webResults = webData?.configured ? webData.results : [];
    return mergeDiscoverResults(results ?? [], webResults, query, subscribedIds);
  }, [results, webData, query, subscribedIds]);

  /**
   * The merged catalog list keyed by domain, for `EntityResults`.
   *
   * Entity search returns neither `paid` nor `subscribed`, and both are already
   * here for the same query — so a publication rail card can open the price
   * portal and render as subscribed without another request or a change to the
   * search service. Later wins on a duplicate domain, matching `items` order.
   */
  const catalogByDomain = useMemo(() => new Map(items.map((i) => [i.domain, i])), [items]);

  const hasQuery = query.trim().length > 0;
  const unread = notif?.unreadCount ?? 0;

  /**
   * One provisioned subscribe.
   *
   * This used to be two independent calls — the search service's `/subscribe`
   * straight from the browser, plus `materialize` on the Node API. They could
   * disagree, and did: `/subscribe` 404'd for any publication absent from the
   * curated catalog, so the inbox subscription landed while the catalog row did
   * not, and Discover went on showing real subscriptions as not subscribed.
   *
   * The server now does both behind one call, which also provisions
   * (`provisionState`, `deliverySource`, the ingest alias) and attempts the
   * publisher signup — none of which the old pair did.
   */
  const handleAlertMe = () => {
    createAlert.mutate({ query: query.trim() }, { onSuccess: () => setView('alerts') });
  };

  const trimmedQuery = query.trim();
  const alreadyRequested = requested.has(trimmedQuery.toLowerCase());
  const handleRequestNewsletter = () => {
    if (!trimmedQuery) return;
    requestNewsletter.mutate(
      { query: trimmedQuery },
      {
        onSuccess: () => {
          setRequested((prev) => new Set(prev).add(trimmedQuery.toLowerCase()));
          showToast({
            variant: 'success',
            message: `Thanks — we’ll look into carrying “${trimmedQuery}”.`,
          });
        },
        onError: () => {
          showToast({ variant: 'error', message: 'Couldn’t send your request. Please try again.' });
        },
      },
    );
  };

  return (
    <section
      className="flex h-full flex-col"
      data-testid="newsletter-discover"
      aria-label="Find newsletters"
    >
      <div className="flex items-center gap-2 border-b border-[color:var(--n-200)] px-4 py-3">
        <div className="relative flex-1">
          <input
            autoFocus
            type="search"
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              setView('search');
            }}
            placeholder="Search every newsletter — try “AI”, “finance”, “react”…"
            aria-label="Search newsletters"
            className="w-full rounded-lg border border-[color:var(--n-300)] bg-[color:var(--n-50)] px-4 py-2.5 text-sm outline-none focus-visible:border-[color:var(--accent)]"
          />
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded px-3 py-2 text-sm text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]"
        >
          {closeLabel}
        </button>
      </div>

      <div
        className="flex gap-1 border-b border-[color:var(--n-200)] px-2"
        role="tablist"
        aria-label="Discovery views"
      >
        <DiscoverTab
          label="Discover"
          active={view === 'search'}
          onClick={() => setView('search')}
        />
        <DiscoverTab
          label="Alerts"
          badge={unread}
          active={view === 'alerts'}
          onClick={() => setView('alerts')}
        />
      </div>

      {view === 'alerts' ? (
        <DiscoverAlerts baseUrl={SEARCH_BASE} />
      ) : (
        <>
          <div
            // Swipeable single row on phones; wraps from sm up so the last chip
            // isn't sliced in half against a scrollbar nobody can see on desktop.
            className="flex gap-1.5 overflow-x-auto border-b border-[color:var(--n-200)] px-4 py-2 sm:flex-wrap sm:overflow-x-visible"
            role="group"
            aria-label="Suggested searches"
            data-testid="discover-suggestions"
          >
            {SUGGESTED_SEARCHES.map((suggestion) => (
              <SuggestionChip
                key={suggestion}
                label={suggestion}
                active={input === suggestion}
                onClick={() => {
                  setInput(suggestion);
                  setView('search');
                }}
              />
            ))}
          </div>

          {hasQuery ? (
            <div className="flex items-center justify-between gap-2 border-b border-[color:var(--n-200)] px-4 py-2">
              <span className="truncate text-xs text-[color:var(--text-muted)]">
                Get notified about new matches.
              </span>
              <button
                type="button"
                onClick={handleAlertMe}
                disabled={createAlert.isPending}
                data-testid="discover-alert-me"
                className="shrink-0 rounded-full border border-[color:var(--accent)] px-3 py-1 text-xs font-medium text-[color:var(--accent)] hover:bg-[color:var(--accent)] hover:text-[color:var(--n-50)] disabled:opacity-50"
              >
                Alert me
              </button>
            </div>
          ) : null}

          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
            {!hasQuery ? (
              starterSuggestions ? (
                <OnboardingSuggestions />
              ) : (
                <EmptyState
                  variant="first-run"
                  illustration={<NoSendersIllustration />}
                  title="Find your next newsletter"
                  description="Search by topic, name, or category. One click to subscribe."
                />
              )
            ) : (
              <>
                {/* Entity-first: creators & publications (with their newsletters,
                    recent posts, socials, related) lead, above the newsletter list. */}
                <EntityResults
                  query={query}
                  catalogByDomain={catalogByDomain}
                  subscribedDomains={subscribedIds}
                  onSubscribe={handleSubscribe}
                  pendingId={pendingId}
                />
                {isLoading ? (
                  // Skeleton only on the first load (no cached results yet). A
                  // background refetch — e.g. after subscribing invalidates the
                  // search query — keeps the list mounted so the user's scroll
                  // position is preserved (previously the list jumped to the top).
                  <LoadingState ariaLabel="Searching newsletters" className="!p-0">
                    {Array.from({ length: 4 }).map((_, i) => (
                      <Skeleton key={i} height={64} />
                    ))}
                  </LoadingState>
                ) : isError ? (
                  <ErrorState
                    title="Search is unavailable"
                    description="The discovery service didn’t respond. Try again in a moment."
                    cta={
                      <button
                        type="button"
                        onClick={() => void refetch()}
                        className="rounded-md bg-[color:var(--accent)] px-3 py-1.5 text-sm font-medium text-[color:var(--n-50)]"
                      >
                        Retry
                      </button>
                    }
                  />
                ) : items.length === 0 && !webFetching ? (
                  <div className="px-1 py-6" data-testid="discover-empty">
                    <p className="text-sm text-[color:var(--text-muted)]">
                      No newsletters match “{query}”. Try a broader keyword — or ask us to carry it.
                    </p>
                    {alreadyRequested ? (
                      <p className="mt-3 flex items-center gap-1.5 text-sm font-medium text-[color:var(--success)]">
                        <HomeIcons.Check size={15} aria-hidden="true" />
                        Requested — we’ll take it from here.
                      </p>
                    ) : (
                      <button
                        type="button"
                        onClick={handleRequestNewsletter}
                        disabled={requestNewsletter.isPending}
                        data-testid="discover-request-newsletter"
                        className="mt-3 rounded-full border border-[color:var(--accent)] px-3 py-1 text-xs font-medium text-[color:var(--accent)] hover:bg-[color:var(--accent)] hover:text-[color:var(--n-50)] disabled:opacity-50"
                      >
                        Request “{query}”
                      </button>
                    )}
                  </div>
                ) : (
                  // One seamless list: catalog + web, merged and ranked together.
                  <ul className="space-y-2" data-testid="discover-results">
                    {items.map((item) => (
                      <DiscoverCard
                        key={item.id}
                        item={item}
                        pending={pendingId === item.id}
                        onSubscribe={(origin) => handleSubscribe(item, origin)}
                        onUnsubscribe={() => handleUnsubscribe(item.id)}
                      />
                    ))}
                    {webUnavailable ? (
                      <li
                        className="flex items-center gap-2 px-1 py-2 text-xs text-[color:var(--text-muted)]"
                        data-testid="discover-web-unavailable"
                      >
                        Couldn’t reach the web just now — showing catalog results only.
                      </li>
                    ) : null}
                  </ul>
                )}
              </>
            )}
          </div>
        </>
      )}

      {portalItem ? (
        <PaidNewsletterPortal
          item={portalItem}
          pending={pendingId === portalItem.id}
          onConfirm={handleConfirmPaid}
          onClose={closePortal}
        />
      ) : null}
    </section>
  );
}

interface DiscoverTabProps {
  label: string;
  active: boolean;
  onClick: () => void;
  badge?: number;
}

function DiscoverTab({ label, active, onClick, badge }: DiscoverTabProps) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      data-testid={`discover-tab-${label.toLowerCase()}`}
      className={`-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium transition-colors ${
        active
          ? 'border-[color:var(--accent)] text-[color:var(--n-900)]'
          : 'border-transparent text-[color:var(--text-muted)] hover:text-[color:var(--n-800)]'
      }`}
    >
      {label}
      {badge ? (
        <span className="min-w-[16px] rounded-full bg-[color:var(--accent)] px-1 text-center text-xs font-semibold text-[color:var(--n-50)]">
          {badge}
        </span>
      ) : null}
    </button>
  );
}

interface SuggestionChipProps {
  label: string;
  active: boolean;
  onClick: () => void;
}

function SuggestionChip({ label, active, onClick }: SuggestionChipProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`shrink-0 whitespace-nowrap rounded-full border px-3 py-1 text-xs transition-colors ${
        active
          ? 'border-[color:var(--accent)] bg-[color:var(--accent)] text-[color:var(--n-50)]'
          : 'border-[color:var(--n-300)] text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]'
      }`}
    >
      {label}
    </button>
  );
}
