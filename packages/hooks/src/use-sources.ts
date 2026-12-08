import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { QueryKey } from '@tanstack/react-query';
import type {
  ListSourcesParams,
  NewsletterSourceDto,
  SourcesListResponse,
  SourceSubscriptionStatus,
  SubscribeToSourceInput,
} from '@nevarro/api-client';
import { useApi } from './api-context.js';
import { invalidateRecommendations, removeRecommendation } from './use-recommendations.js';

/**
 * The source registry — the publications a user can subscribe to in one click,
 * and the provisioning state of the ones they have.
 */

export function sourcesQueryKey(params?: ListSourcesParams): QueryKey {
  return ['sources', params ?? {}];
}

export function sourceSubscriptionQueryKey(sourceId: string): QueryKey {
  return ['sources', sourceId, 'subscription'];
}

export function useSources(params?: ListSourcesParams, options?: { enabled?: boolean }) {
  const api = useApi();
  return useQuery<SourcesListResponse>({
    queryKey: sourcesQueryKey(params),
    queryFn: () => api.listSources(params),
    enabled: options?.enabled ?? true,
  });
}

export function useSource(sourceId: string | null, options?: { enabled?: boolean }) {
  const api = useApi();
  return useQuery<NewsletterSourceDto>({
    queryKey: ['sources', sourceId],
    queryFn: () => api.getSource(sourceId!),
    enabled: (options?.enabled ?? true) && Boolean(sourceId),
  });
}

/** Poll while setup is still in flight, so the status modal advances itself. */
const PENDING_POLL_MS = 2000;
/**
 * Poll while a handoff is outstanding — far slower, because the thing being
 * waited for is a *delivered edition*, which takes minutes to days, not
 * seconds. Two-second polling here would be thousands of pointless requests for
 * an event that cannot arrive that fast.
 */
const HANDOFF_POLL_MS = 30_000;

/**
 * A subscription's provisioning state. While it's `PENDING` the backend is still
 * fetching a feed or talking to the publisher, so this polls — which is what
 * lets the modal move from "Setting up…" to a result without the user doing
 * anything. Terminal states stop the polling.
 */
export function useSourceSubscription(sourceId: string | null, options?: { enabled?: boolean }) {
  const api = useApi();
  return useQuery<SourceSubscriptionStatus>({
    queryKey: sourceSubscriptionQueryKey(sourceId ?? ''),
    queryFn: () => api.getSourceSubscription(sourceId!),
    enabled: (options?.enabled ?? true) && Boolean(sourceId),
    refetchInterval: (query) => {
      const state = query.state.data?.provisionState;
      if (state === 'PENDING') return PENDING_POLL_MS;
      // The reader has been handed off to the publisher. Only a delivered
      // edition promotes this, so it is polled slowly rather than not at all:
      // without it, someone who finishes the handoff sits on "Waiting on the
      // publisher" until they reload the page, however long the edition takes.
      if (state === 'VERIFICATION_REQUIRED') return HANDOFF_POLL_MS;
      return false;
    },
    // Overrides the global `refetchOnWindowFocus: false`, and narrowly.
    //
    // The handoff sends the reader to the publisher in another tab. Coming back
    // is the single most informative moment there is — the one instant we know
    // something may have changed — and it costs one request. The global default
    // is off because most queries would refetch for no reason; this one has one.
    refetchOnWindowFocus: true,
  });
}

/**
 * Subscribing changes what's in the inbox, what's in the spend view, the card's
 * own badge and the "For you" board, so it sweeps all of those key prefixes.
 */
function useInvalidateAfterSubscriptionChange() {
  const queryClient = useQueryClient();
  return (sourceId: string) => {
    void queryClient.invalidateQueries({ queryKey: ['sources'] });
    void queryClient.invalidateQueries({ queryKey: sourceSubscriptionQueryKey(sourceId) });
    void queryClient.invalidateQueries({ queryKey: ['subscriptions'] });
    void queryClient.invalidateQueries({ queryKey: ['issues'] });
    // A source and its sender are 1:1, so following one here retires whatever
    // the taste model was recommending for the same publication — and
    // unfollowing makes it eligible again.
    invalidateRecommendations(queryClient);
  };
}

export function useSubscribeToSource() {
  const api = useApi();
  const queryClient = useQueryClient();
  const invalidate = useInvalidateAfterSubscriptionChange();

  return useMutation<
    SourceSubscriptionStatus,
    Error,
    { sourceId: string; input?: SubscribeToSourceInput }
  >({
    mutationFn: ({ sourceId, input }) => api.subscribeToSource(sourceId, input),
    onSuccess: (status) => {
      // Seed the status cache from the response so the modal renders the real
      // outcome immediately instead of flashing a loading state first.
      queryClient.setQueryData(sourceSubscriptionQueryKey(status.sourceId), status);
      // Drop it from the board straight away rather than waiting on the
      // refetch: the domain only becomes known here, in the response.
      removeRecommendation(queryClient, { domain: status.domain });
      invalidate(status.sourceId);
    },
  });
}

export function useUnsubscribeFromSource() {
  const api = useApi();
  const queryClient = useQueryClient();
  const invalidate = useInvalidateAfterSubscriptionChange();

  return useMutation<SourceSubscriptionStatus, Error, string>({
    mutationFn: (sourceId) => api.unsubscribeFromSource(sourceId),
    onSuccess: (status) => {
      queryClient.setQueryData(sourceSubscriptionQueryKey(status.sourceId), status);
      invalidate(status.sourceId);
    },
  });
}

/**
 * Records the verification handoff. Note it returns a status still in
 * VERIFICATION_REQUIRED — by design, since only a delivered edition proves the
 * signup worked.
 */
export function useAckSourceVerification() {
  const api = useApi();
  const queryClient = useQueryClient();

  return useMutation<SourceSubscriptionStatus, Error, string>({
    mutationFn: (sourceId) => api.ackSourceVerification(sourceId),
    onSuccess: (status) => {
      queryClient.setQueryData(sourceSubscriptionQueryKey(status.sourceId), status);
    },
  });
}
