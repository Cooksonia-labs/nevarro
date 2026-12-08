import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { QueryKey } from '@tanstack/react-query';
import type {
  CancelCandidatesResponse,
  SavingsSummary,
  SourceSubscriptionStatus,
  SubscribeInput,
  SubscriptionSummary,
  SubscriptionsListResponse,
  UnsubscribeCascadeResponse,
} from '@nevarro/api-client';
import { useApi } from './api-context.js';
import { catalogSubscriptionsQueryKey } from './use-newsletter-search.js';
import {
  cancelRecommendationFetches,
  invalidateRecommendations,
  removeRecommendation,
  restoreRecommendations,
} from './use-recommendations.js';

export function subscriptionsQueryKey(): QueryKey {
  return ['subscriptions'];
}

export function useSubscriptions(options?: { enabled?: boolean }) {
  const api = useApi();
  return useQuery<SubscriptionsListResponse>({
    queryKey: subscriptionsQueryKey(),
    queryFn: () => api.listSubscriptions(),
    enabled: options?.enabled ?? true,
  });
}

/**
 * Spend hero-card summary (Task 6.1). Keyed under `['subscriptions', …]` so the
 * unsubscribe cascade's `['subscriptions']` invalidation refreshes it for free.
 */
export function useSubscriptionSummary(options?: { enabled?: boolean }) {
  const api = useApi();
  return useQuery<SubscriptionSummary>({
    queryKey: [...subscriptionsQueryKey(), 'summary'],
    queryFn: () => api.getSubscriptionSummary(),
    enabled: options?.enabled ?? true,
  });
}

/** "Consider cancelling" candidates (Task 6.2). */
export function useCancelCandidates(options?: { enabled?: boolean }) {
  const api = useApi();
  return useQuery<CancelCandidatesResponse>({
    queryKey: [...subscriptionsQueryKey(), 'cancel-candidates'],
    queryFn: () => api.getCancelCandidates(),
    enabled: options?.enabled ?? true,
  });
}

/** Cumulative "Total saved by cancelling" stat (Task 6.3). */
export function useSavings(options?: { enabled?: boolean }) {
  const api = useApi();
  return useQuery<SavingsSummary>({
    queryKey: [...subscriptionsQueryKey(), 'savings'],
    queryFn: () => api.getSavings(),
    enabled: options?.enabled ?? true,
  });
}

/**
 * **The subscribe.** Every surface that follows a publication uses this.
 *
 * It routes through `POST /subscriptions/subscribe`, which provisions: it records
 * `provisionState` and `deliverySource`, mints the per-subscription ingest alias
 * before any publisher signup, attempts that signup, and tells the search service
 * so Discover's "subscribed" tick matches reality.
 *
 * Takes either catalog/web metadata or a bare `senderId`. It is the only
 * subscribe hook — the unprovisioned ones it replaced were removed rather than
 * deprecated, because a dead subscribe path is exactly what a future session
 * finds and revives.
 *
 * Invalidates the inbox, the subscriptions list, and the discovery caches so a
 * freshly-subscribed publication stops offering a Subscribe button.
 *
 * **It also pulls the newsletter off every "For you" board, optimistically.**
 * This used to be the opposite: recommendations were deliberately left alone so
 * the card could flip to a "Subscribed" chip in place. The server does exclude
 * subscribed senders — but only "on next rebuild", and nothing invalidated the
 * board, so the chip sat there until a remount or a full reload and the surface
 * filled up with publications the reader already had. Removing it and letting
 * the refetch backfill is what "for you" has to mean.
 */
export function useSubscribe() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<
    SourceSubscriptionStatus,
    Error,
    SubscribeInput,
    { previousRecommendations: ReturnType<typeof removeRecommendation> }
  >({
    mutationFn: (input) => api.subscribe(input),
    onMutate: async (input) => {
      await cancelRecommendationFetches(queryClient);
      // The input is a union: a rec carries `senderId`, a catalog result carries
      // `domain`. Either identifies the publication that must leave the board.
      return {
        previousRecommendations: removeRecommendation(queryClient, {
          senderId: 'senderId' in input ? input.senderId : null,
          domain: 'domain' in input ? input.domain : null,
        }),
      };
    },
    onError: (_err, _input, context) =>
      restoreRecommendations(queryClient, context?.previousRecommendations),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['issues'] });
      queryClient.invalidateQueries({ queryKey: subscriptionsQueryKey() });
      queryClient.invalidateQueries({ queryKey: ['newsletter-search'] });
      // Discover's entity rails are a *separate* query from the newsletter list
      // (`useEntitySearch`, key `['entity-search', q]`). Leaving it out meant the
      // list below a search refreshed while the People/Publications rails above
      // it kept serving the pre-subscribe answer.
      queryClient.invalidateQueries({ queryKey: ['entity-search'] });
      queryClient.invalidateQueries({ queryKey: catalogSubscriptionsQueryKey() });
      queryClient.invalidateQueries({ queryKey: ['sources'] });
    },
    // Settled, not success: a failed subscribe restored the board from a
    // snapshot, and that snapshot can itself be stale.
    onSettled: () => invalidateRecommendations(queryClient),
  });
}

/**
 * Fires the unsubscribe cascade for one subscription: RFC 8058 one-click, then
 * an email fallback. The response's `unsubState` drives the status message the
 * UI shows.
 *
 * It deliberately stops there. The headless-browser tier used to run from here
 * automatically whenever both failed; it now needs
 * `useFinishUnsubscribeWithBrowser` and a reader who asked for it.
 */
export function useUnsubscribeSubscription() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<UnsubscribeCascadeResponse, Error, string>({
    mutationFn: (subscriptionId) => api.unsubscribeSubscription(subscriptionId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: subscriptionsQueryKey() });
      queryClient.invalidateQueries({ queryKey: ['issues'] });
    },
  });
}

/**
 * Ask for a headless-browser attempt at one unsubscribe the cascade could not
 * finish (tier 3).
 *
 * Its own hook, not a flag on `useUnsubscribeSubscription`, because it is its
 * own decision — this drives a bot through a publisher's pages, so the reader
 * has to have seen tiers 1-2 fail and asked. Invalidates the same keys: the
 * row's `unsubState` moves to PENDING and the list renders that.
 */
export function useFinishUnsubscribeWithBrowser() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<UnsubscribeCascadeResponse, Error, string>({
    mutationFn: (subscriptionId) => api.finishUnsubscribeWithBrowser(subscriptionId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: subscriptionsQueryKey() });
      queryClient.invalidateQueries({ queryKey: ['issues'] });
    },
  });
}
