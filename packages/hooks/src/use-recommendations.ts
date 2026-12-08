import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import type {
  EditorialPick,
  ListEditorialPicksResponse,
  ListRecommendationsResponse,
  RecommendationSignal,
  CreateEditorialPickInput,
  UpdateEditorialPickInput,
} from '@nevarro/api-client';
import { useApi } from './api-context.js';

export function recommendationsQueryKey(limit?: number, onboarding?: boolean): QueryKey {
  return ['recommendations', { limit: limit ?? 20, onboarding: onboarding ?? false }];
}

export function editorialPicksQueryKey(): QueryKey {
  return ['admin', 'editorial-picks'];
}

/** Every cached "For you" board, whatever `limit` / `onboarding` variant it was
 *  fetched under — the key carries both, so a single-key write would miss the
 *  onboarding board while updating the main one. */
const ALL_RECOMMENDATIONS = { queryKey: ['recommendations'] as QueryKey };

type RecommendationSnapshot = [QueryKey, ListRecommendationsResponse | undefined][];

/**
 * Drop a newsletter from every cached recommendation board and hand back the
 * snapshots to restore if the mutation that prompted it fails.
 *
 * Matched by sender id *or* domain because the two subscribe paths know
 * different things: subscribing to a recommendation carries a `senderId`, while
 * subscribing through the source registry comes back with a domain. A source
 * and its sender are 1:1, so the same publication must leave the board either way.
 */
export function removeRecommendation(
  queryClient: QueryClient,
  match: { senderId?: string | null; domain?: string | null },
): RecommendationSnapshot {
  const previous = queryClient.getQueriesData<ListRecommendationsResponse>(ALL_RECOMMENDATIONS);
  const domain = match.domain?.toLowerCase() ?? null;
  queryClient.setQueriesData<ListRecommendationsResponse>(ALL_RECOMMENDATIONS, (old) =>
    old
      ? {
          items: old.items.filter(
            (rec) =>
              !(match.senderId != null && rec.senderId === match.senderId) &&
              !(domain !== null && rec.sender.domain.toLowerCase() === domain),
          ),
        }
      : old,
  );
  return previous;
}

export function restoreRecommendations(
  queryClient: QueryClient,
  snapshot: RecommendationSnapshot | undefined,
): void {
  for (const [key, data] of snapshot ?? []) {
    if (data) queryClient.setQueryData(key, data);
  }
}

/** Stop in-flight board fetches before an optimistic edit, or a response that
 *  was already on the wire lands on top of it and the card reappears. */
export async function cancelRecommendationFetches(queryClient: QueryClient): Promise<void> {
  await queryClient.cancelQueries(ALL_RECOMMENDATIONS);
}

export function invalidateRecommendations(queryClient: QueryClient): void {
  void queryClient.invalidateQueries(ALL_RECOMMENDATIONS);
}

/** How often the "For you" board refills itself while you're looking at it. */
const RECS_POLL_MS = 60_000;

/**
 * The "For you" board. It keeps itself current rather than freezing at whatever
 * the first render fetched: subscribing, voting, a nightly CF rebuild and a new
 * editorial pick all change what should be on it, and before this the list only
 * rebuilt on remount or a full reload.
 *
 * Both overrides are narrow and deliberate. `refetchIntervalInBackground` stays
 * at its default `false`, so a hidden tab doesn't poll; and the ranker is
 * deterministic for unchanged inputs, so a tick returns an identical list and
 * the grid doesn't shuffle under the pointer.
 */
export function useRecommendations(limit?: number, options?: { onboarding?: boolean }) {
  const api = useApi();
  const onboarding = options?.onboarding ?? false;
  return useQuery<ListRecommendationsResponse>({
    queryKey: recommendationsQueryKey(limit, onboarding),
    queryFn: () => api.listRecommendations(limit, onboarding),
    refetchInterval: RECS_POLL_MS,
    // Overrides the global `refetchOnWindowFocus: false`: subscribing in
    // another tab (or at the publisher) should be reflected on return.
    refetchOnWindowFocus: true,
  });
}

interface FeedbackInput {
  senderId: string;
  signal: RecommendationSignal;
}

export function useRecommendationFeedback() {
  const api = useApi();
  const queryClient = useQueryClient();

  return useMutation<void, Error, FeedbackInput, { previous: RecommendationSnapshot }>({
    mutationFn: ({ senderId, signal }) => api.sendRecommendationFeedback(senderId, signal),
    onMutate: async ({ senderId, signal }) => {
      await cancelRecommendationFetches(queryClient);
      // "More like this" trains the model but leaves the card; "not for me"
      // takes it away, which is the whole point of pressing it.
      const previous =
        signal === 'DOWN'
          ? removeRecommendation(queryClient, { senderId })
          : queryClient.getQueriesData<ListRecommendationsResponse>(ALL_RECOMMENDATIONS);
      return { previous };
    },
    onError: (_err, _vars, context) => restoreRecommendations(queryClient, context?.previous),
    onSettled: () => invalidateRecommendations(queryClient),
  });
}

export function useEditorialPicks() {
  const api = useApi();
  return useQuery<ListEditorialPicksResponse>({
    queryKey: editorialPicksQueryKey(),
    queryFn: () => api.listEditorialPicks(),
  });
}

export function useCreateEditorialPick() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<EditorialPick, Error, CreateEditorialPickInput>({
    mutationFn: (input) => api.createEditorialPick(input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: editorialPicksQueryKey() });
    },
  });
}

export function useUpdateEditorialPick() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<EditorialPick, Error, { id: string; input: UpdateEditorialPickInput }>({
    mutationFn: ({ id, input }) => api.updateEditorialPick(id, input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: editorialPicksQueryKey() });
    },
  });
}

export function useDeleteEditorialPick() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<void, Error, string>({
    mutationFn: (id) => api.deleteEditorialPick(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: editorialPicksQueryKey() });
    },
  });
}
