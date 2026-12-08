import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import type {
  AddStackItemInput,
  CommunityStacksResponse,
  CreateStackInput,
  ExploreStacksParams,
  PinnedStackResponse,
  PublicStack,
  SaveStackResult,
  StackDetail,
  StacksListResponse,
  SubscribeStackResult,
  UpdateStackInput,
} from '@nevarro/api-client';
import { useApi } from './api-context.js';

export function stacksQueryKey(): QueryKey {
  return ['stacks'];
}

export function stackQueryKey(id: string): QueryKey {
  return ['stacks', id];
}

/** Prime the detail cache and refresh the grid after any stack mutation. */
function syncStack(queryClient: QueryClient, stack: StackDetail): void {
  queryClient.setQueryData(stackQueryKey(stack.id), stack);
  void queryClient.invalidateQueries({ queryKey: stacksQueryKey() });
}

/** The current user's stacks (grid summaries). */
export function useStacks() {
  const api = useApi();
  return useQuery<StacksListResponse>({
    queryKey: stacksQueryKey(),
    queryFn: () => api.listStacks(),
  });
}

/** One stack with its full, ordered item list. Disabled until `id` is set. */
export function useStack(id: string, options?: { enabled?: boolean }) {
  const api = useApi();
  return useQuery<StackDetail>({
    queryKey: stackQueryKey(id),
    queryFn: () => api.getStack(id),
    enabled: (options?.enabled ?? true) && !!id,
  });
}

export function useCreateStack() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<StackDetail, Error, CreateStackInput>({
    mutationFn: (input) => api.createStack(input),
    onSuccess: (stack) => syncStack(queryClient, stack),
  });
}

export function useUpdateStack(id: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<StackDetail, Error, UpdateStackInput>({
    mutationFn: (input) => api.updateStack(id, input),
    onSuccess: (stack) => syncStack(queryClient, stack),
  });
}

export function useDeleteStack() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<void, Error, string>({
    mutationFn: (id) => api.deleteStack(id),
    onSuccess: (_v, id) => {
      queryClient.removeQueries({ queryKey: stackQueryKey(id) });
      void queryClient.invalidateQueries({ queryKey: stacksQueryKey() });
    },
  });
}

export function useAddStackItem(id: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<StackDetail, Error, AddStackItemInput>({
    mutationFn: (input) => api.addStackItem(id, input),
    onSuccess: (stack) => syncStack(queryClient, stack),
  });
}

/** Add a newsletter to a stack chosen at call time (the "Add to stack" menu,
 *  where the target stack isn't known when the hook mounts). */
export function useAddToAnyStack() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<StackDetail, Error, { stackId: string; input: AddStackItemInput }>({
    mutationFn: ({ stackId, input }) => api.addStackItem(stackId, input),
    onSuccess: (stack) => syncStack(queryClient, stack),
  });
}

/**
 * `useAddToAnyStack`, but the grid updates on the same frame as the drop.
 *
 * A drag ends with the reader's hand already off the row, so a count that
 * arrives a round-trip later reads as "did that work?". Everything else in this
 * file is `onSuccess`-only, which is fine for a dialog with a button that can
 * show a spinner and wrong for a gesture.
 *
 * The rollback matters more than the optimism: `addStackItem` upserts on
 * `[stackId, domain]`, so re-adding an existing newsletter is a no-op that
 * still returns 200 — but a *failed* add must put the count back, or the reader
 * is looking at a stack that says it holds something it does not.
 *
 * Mirrors the `onMutate`/`onError`/`onSettled` triad in `use-issues.ts`; the
 * typed fourth generic is the rollback context.
 */
export function useAddToAnyStackOptimistic() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<
    StackDetail,
    Error,
    { stackId: string; input: AddStackItemInput },
    { previous: StacksListResponse | undefined }
  >({
    mutationFn: ({ stackId, input }) => api.addStackItem(stackId, input),
    onMutate: async ({ stackId }) => {
      await queryClient.cancelQueries({ queryKey: stacksQueryKey() });
      const previous = queryClient.getQueryData<StacksListResponse>(stacksQueryKey());
      queryClient.setQueryData<StacksListResponse>(stacksQueryKey(), (data) =>
        data
          ? {
              ...data,
              stacks: data.stacks.map((s) =>
                s.id === stackId ? { ...s, itemCount: s.itemCount + 1 } : s,
              ),
            }
          : data,
      );
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(stacksQueryKey(), context.previous);
    },
    onSuccess: (stack) => syncStack(queryClient, stack),
    onSettled: () => {
      // The server is the authority on the count — the upsert means an add can
      // legitimately leave it unchanged.
      void queryClient.invalidateQueries({ queryKey: stacksQueryKey() });
    },
  });
}

/**
 * Remove an item from a stack chosen at call time.
 *
 * `useRemoveStackItem` binds its stack at mount, which cannot serve an undo:
 * the stack is only known once the reader has dropped something on it.
 */
export function useRemoveStackItemFromAny() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<StackDetail, Error, { stackId: string; itemId: string }>({
    mutationFn: ({ stackId, itemId }) => api.removeStackItem(stackId, itemId),
    onSuccess: (stack) => syncStack(queryClient, stack),
  });
}

export function useRemoveStackItem(id: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<StackDetail, Error, string>({
    mutationFn: (itemId) => api.removeStackItem(id, itemId),
    onSuccess: (stack) => syncStack(queryClient, stack),
  });
}

/**
 * Reorder a stack's newsletters.
 *
 * The optimistic write is what makes a **drag** feel like a drag. Without it the
 * list keeps the server's order until the round trip lands, so the row the
 * reader just dropped visibly springs back to where it came from and then
 * re-settles — which reads as a failed drag, not a slow one. The arrow buttons
 * tolerated that; a pointer gesture does not.
 *
 * `onSuccess` still writes the server's `StackDetail`, so the response remains
 * the source of truth (it also carries the recomputed `position` values).
 */
export function useReorderStackItems(id: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<StackDetail, Error, string[], { previous: StackDetail | undefined }>({
    mutationFn: (itemIds) => api.reorderStackItems(id, itemIds),
    onMutate: async (itemIds) => {
      await queryClient.cancelQueries({ queryKey: stackQueryKey(id) });
      const previous = queryClient.getQueryData<StackDetail>(stackQueryKey(id));
      if (previous) {
        const byId = new Map(previous.items.map((item) => [item.id, item]));
        // Mirrors the server: the given ids first, in order, then anything the
        // caller left out — so a stale client list can never drop an item.
        const ordered = itemIds.flatMap((itemId) => {
          const item = byId.get(itemId);
          return item ? [item] : [];
        });
        const seen = new Set(ordered.map((item) => item.id));
        const trailing = previous.items.filter((item) => !seen.has(item.id));
        queryClient.setQueryData<StackDetail>(stackQueryKey(id), {
          ...previous,
          items: [...ordered, ...trailing].map((item, index) => ({ ...item, position: index })),
        });
      }
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(stackQueryKey(id), context.previous);
    },
    onSuccess: (stack) => syncStack(queryClient, stack),
  });
}

export function useSubscribeToStack(id: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<SubscribeStackResult, Error, void>({
    mutationFn: () => api.subscribeToStack(id),
    onSuccess: () => {
      // New subscriptions change the inbox + subscription/cost views.
      void queryClient.invalidateQueries({ queryKey: ['subscriptions'] });
      void queryClient.invalidateQueries({ queryKey: ['issues'] });
    },
  });
}

export function publicStackQueryKey(token: string): QueryKey {
  return ['stack', 'public', token];
}

/** A shared stack fetched by public token. `retry: false` so a 404/410 renders
 *  the not-found state immediately instead of retrying. */
export function usePublicStack(token: string | undefined) {
  const api = useApi();
  return useQuery<PublicStack, Error>({
    queryKey: publicStackQueryKey(token ?? ''),
    queryFn: () => api.getPublicStack(token as string),
    enabled: !!token,
    retry: false,
  });
}

export function useSubscribeToPublicStack(token: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<SubscribeStackResult, Error, void>({
    mutationFn: () => api.subscribeToPublicStack(token),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['subscriptions'] });
      void queryClient.invalidateQueries({ queryKey: ['issues'] });
    },
  });
}

// ── Community: Explore + save/follow ─────────────────────────────────────────

export function exploreStacksQueryKey(category?: string): QueryKey {
  return ['stacks', 'explore', category ?? null];
}

export function savedStacksQueryKey(): QueryKey {
  return ['stacks', 'saved'];
}

/** Public stacks for the community Explore grid, ranked by saves/views/recency. */
export function useExploreStacks(params?: ExploreStacksParams) {
  const api = useApi();
  return useQuery<CommunityStacksResponse>({
    queryKey: exploreStacksQueryKey(params?.category),
    queryFn: () => api.exploreStacks(params),
  });
}

/** Stacks the current user has saved (their "Saved" shelf). */
export function useSavedStacks() {
  const api = useApi();
  return useQuery<CommunityStacksResponse>({
    queryKey: savedStacksQueryKey(),
    queryFn: () => api.listSavedStacks(),
  });
}

/** Refresh the Explore grid + Saved shelf after a save/unsave. */
function invalidateCommunity(queryClient: ReturnType<typeof useQueryClient>): void {
  void queryClient.invalidateQueries({ queryKey: ['stacks', 'explore'] });
  void queryClient.invalidateQueries({ queryKey: savedStacksQueryKey() });
}

export function useSaveStack() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<SaveStackResult, Error, string>({
    mutationFn: (stackId) => api.saveStack(stackId),
    onSuccess: () => invalidateCommunity(queryClient),
  });
}

export function useUnsaveStack() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<SaveStackResult, Error, string>({
    mutationFn: (stackId) => api.unsaveStack(stackId),
    onSuccess: () => invalidateCommunity(queryClient),
  });
}

export function pinnedStackQueryKey(): QueryKey {
  return ['stacks', 'pinned'];
}

/** The stack pinned to the top of Home, or null when nothing is pinned. */
export function usePinnedStack() {
  const api = useApi();
  return useQuery<PinnedStackResponse>({
    queryKey: pinnedStackQueryKey(),
    queryFn: () => api.getPinnedStack(),
  });
}

/**
 * Pin a stack to the top of Home; pass `null` to clear it.
 *
 * Writes the server's answer straight into the cache rather than invalidating,
 * so the card on Home appears (or leaves) on the same frame as the click. The
 * grid is invalidated too, because every card's pin control reads this query.
 */
export function useSetPinnedStack() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<PinnedStackResponse, Error, string | null>({
    mutationFn: (stackId) => api.setPinnedStack(stackId),
    onSuccess: (result) => {
      queryClient.setQueryData(pinnedStackQueryKey(), result);
    },
  });
}
