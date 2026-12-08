import { useState } from 'react';
import { useAuth, useNewsletterSearch, useRecommendations, useSubscribe } from '@nevarro/hooks';
import type { Recommendation } from '@nevarro/api-client';
import { HomeIcons, Skeleton } from '@nevarro/ui';
import { SEARCH_BASE } from '../../lib/config';
import { triggerSubscribeDelight } from '../../lib/delight/subscribe-delight';
import { pickCatalogStarters, type StarterSuggestion } from '../../lib/onboarding/starters';
import { useToast } from '../../lib/toast';
import { NewsletterLogo } from '../inbox/NewsletterLogo';

export type { StarterSuggestion };

/**
 * The last resort, not the first-run default.
 *
 * These three used to be what every new account saw, because the recommender
 * needs reading signal and has none on a first run. They now sit behind the
 * catalog: reached only when the user declared no interests, or when the catalog
 * query found nothing in the ones they did. They mirror the search-service seed
 * catalog so a subscribe still seeds real issues.
 */
export const POPULAR_STARTERS: StarterSuggestion[] = [
  {
    newsletterId: 'morningbrew.com',
    name: 'Morning Brew',
    domain: 'morningbrew.com',
    signupUrl: 'https://www.morningbrew.com/',
    category: 'business',
    description: 'A witty five-minute rundown of the day’s biggest business and finance stories.',
  },
  {
    newsletterId: 'platformer.news',
    name: 'Platformer',
    domain: 'platformer.news',
    signupUrl: 'https://www.platformer.news/',
    category: 'tech',
    description: 'Casey Newton on social platforms, technology, and power.',
  },
  {
    newsletterId: 'tldr.tech',
    name: 'TLDR',
    domain: 'tldr.tech',
    signupUrl: 'https://tldr.tech/',
    category: 'tech',
    description: 'Byte-sized tech, science, and coding news — a five-minute daily read.',
  },
];

function domainFromEmail(email: string): string {
  const at = email.lastIndexOf('@');
  return at >= 0 ? email.slice(at + 1) : email;
}

/**
 * Is this recommendation good enough to be one of three cards on the very first
 * screen of a new account?
 *
 * A brand-new reader who picked "Tech" and "AI" was shown **"Ross Boulton —
 * uncategorized"** in slot two: a crawled row with a person's name and no
 * subject, presented as "Popular to start". Three cards is a tiny, high-stakes
 * shelf — one obviously-broken entry makes the other two look untrustworthy.
 *
 * `null` category means "not classified yet" and is fine — plenty of good
 * senders sit there. The literal `uncategorized` is the catalog saying it
 * looked and found nothing, which is the case worth dropping.
 */
export function isPresentableStarter(r: Recommendation): boolean {
  const name = r.sender.fromName?.trim() ?? '';
  if (name.length === 0) return false;
  return r.sender.category?.trim().toLowerCase() !== 'uncategorized';
}

/**
 * Turn recommender output into starter cards, dropping unpresentable rows and
 * falling back to the seed list when nothing usable is left. Pure — unit tested.
 */
export function pickStarterSuggestions(
  recs: Recommendation[] | undefined,
  limit = 3,
): StarterSuggestion[] {
  const mapped: StarterSuggestion[] = (recs ?? [])
    .filter(isPresentableStarter)
    .slice(0, limit)
    .map((r) => ({
      newsletterId: r.senderId,
      name: r.sender.fromName,
      domain: r.sender.domain || domainFromEmail(r.sender.fromEmail),
      description: r.editorialBlurb ?? undefined,
      category: r.sender.category,
    }));
  return mapped.length > 0 ? mapped : POPULAR_STARTERS.slice(0, limit);
}

/**
 * First-run "get me started" block: three one-tap newsletters that subscribe
 * and seed the inbox immediately, so a brand-new account is never empty. Shown
 * on the onboarding discovery surface before the user searches.
 */
export function OnboardingSuggestions() {
  const { data, isLoading } = useRecommendations(3, { onboarding: true });
  const { user } = useAuth();
  const interests = user?.interests ?? [];

  // The catalog leg. Only runs when the recommender came back empty — which on a
  // first run is every time, but the check keeps a returning user's real
  // recommendations first, where they belong.
  //
  // One query for every interest at once, joined: `/discover` is a relevance
  // search, so "tech ai gaming" matches all three and the spread is decided in
  // `pickCatalogStarters` rather than by issuing three requests. `enabled` is
  // implicit — `useNewsletterSearch` skips an empty query, so a user who
  // declared nothing never fires it.

  // Filtered *before* we decide whether the recommender answered at all. A
  // response of three unpresentable rows is not an answer — treating it as one
  // is what put "uncategorized" on the first screen while the interests the
  // reader had just picked went unused.
  const recs = (data?.items ?? []).filter(isPresentableStarter);
  const catalogTerm = recs.length === 0 ? interests.join(' ') : '';
  const catalog = useNewsletterSearch(catalogTerm, { baseUrl: SEARCH_BASE });

  const catalogStarters = pickCatalogStarters({ results: catalog.data ?? [], interests });
  const fromInterests = recs.length === 0 && catalogStarters.length > 0;
  const suggestions =
    recs.length > 0
      ? pickStarterSuggestions(recs)
      : fromInterests
        ? catalogStarters
        : POPULAR_STARTERS.slice(0, 3);

  // Both legs gate the skeleton. Showing the hardcoded three while the catalog
  // is still in flight would flash a worse answer and then replace it, which
  // reads as a bug.
  const loading = isLoading || (catalogTerm !== '' && catalog.isLoading);

  const subscribeMutation = useSubscribe();
  const { showToast } = useToast();
  const [subscribed, setSubscribed] = useState<Set<string>>(new Set());

  // Optimistic flip so the tap feels instant, then roll back if the write never
  // landed. Without the rollback the card sits on a green "Added" for a
  // subscription that does not exist — and the subscribe 503s whenever R2 is
  // unconfigured, so that is a routine local outcome, not a rare one. Mirrors
  // DiscoverSpace's onSubscribe.
  //
  // This used to call `materialize` directly, which created the inbox
  // subscription but recorded no provisioning and never told the search service —
  // so a first-run subscribe was invisible to Discover's "subscribed" tick and
  // never attempted a publisher signup. First-run is the worst place to have had
  // that: it failed silently, with no error for the user to react to.
  const subscribe = (s: StarterSuggestion, origin?: { x: number; y: number }) => {
    setSubscribed((prev) => new Set(prev).add(s.newsletterId));
    subscribeMutation.mutate(
      {
        newsletterId: s.newsletterId,
        name: s.name,
        domain: s.domain,
        category: s.category ?? null,
        ...(s.signupUrl ? { signupUrl: s.signupUrl } : {}),
      },
      {
        onSuccess: () => {
          // Celebrate only once it actually persisted — confetti over a failed
          // subscribe is worse than silence.
          triggerSubscribeDelight(origin);
          showToast({ variant: 'success', message: `Subscribed to ${s.name}` });
        },
        onError: () => {
          setSubscribed((prev) => {
            const next = new Set(prev);
            next.delete(s.newsletterId);
            return next;
          });
          showToast({ variant: 'error', message: 'Couldn’t subscribe. Please try again.' });
        },
      },
    );
  };

  return (
    <div data-testid="onboarding-suggestions">
      {/*
        The heading has to follow the source. "Popular to start" is true of the
        curated fallback and false of an interest-matched list — and claiming
        popularity for a pick that was made on the reader's own stated topics is
        the same small dishonesty as an ACTIVE subscription no publisher has
        heard of. Cheap to get right, so get it right.
      */}
      <h2 className="text-xs font-bold uppercase tracking-wider text-muted">
        {fromInterests ? 'Picked for your interests' : 'Popular to start'}
      </h2>
      <p className="mt-2 text-sm text-muted">
        Subscribe to a couple and we’ll fill your inbox right away — or search for anything below.
      </p>

      <ul className="mt-4 space-y-2">
        {loading
          ? Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} height={72} />)
          : suggestions.map((s) => (
              <SuggestionCard
                key={s.newsletterId}
                suggestion={s}
                subscribed={subscribed.has(s.newsletterId)}
                pending={subscribeMutation.isPending}
                onSubscribe={(origin) => subscribe(s, origin)}
              />
            ))}
      </ul>
    </div>
  );
}

interface SuggestionCardProps {
  suggestion: StarterSuggestion;
  subscribed: boolean;
  pending: boolean;
  onSubscribe: (origin?: { x: number; y: number }) => void;
}

function SuggestionCard({ suggestion, subscribed, pending, onSubscribe }: SuggestionCardProps) {
  return (
    <li className="flex items-start justify-between gap-3 rounded-lg border border-[color:var(--n-200)] p-3">
      <div className="flex min-w-0 gap-3">
        <NewsletterLogo domain={suggestion.domain} name={suggestion.name} />
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <p className="truncate text-base font-semibold text-[color:var(--n-900)]">
              {suggestion.name}
            </p>
            {suggestion.category ? (
              <span className="shrink-0 rounded-full bg-[color:var(--n-100)] px-2 py-0.5 text-xs text-muted">
                {suggestion.category}
              </span>
            ) : null}
          </div>
          {suggestion.description ? (
            <p className="mt-1 line-clamp-2 text-sm text-muted">{suggestion.description}</p>
          ) : null}
        </div>
      </div>

      {subscribed ? (
        <span
          className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[color:var(--n-300)] px-3 py-1.5 text-sm font-medium text-[color:var(--n-700)]"
          data-testid={`starter-subscribed-${suggestion.newsletterId}`}
        >
          <HomeIcons.Check size={15} aria-hidden="true" />
          Added
        </span>
      ) : (
        <button
          type="button"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            onSubscribe({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
          }}
          disabled={pending}
          data-testid={`starter-subscribe-${suggestion.newsletterId}`}
          className="shrink-0 rounded-md bg-[color:var(--accent)] px-3 py-1.5 text-sm font-semibold text-[color:var(--n-50)] hover:opacity-90 disabled:opacity-50"
        >
          Subscribe
        </button>
      )}
    </li>
  );
}
