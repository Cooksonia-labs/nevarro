import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { QueryKey } from '@tanstack/react-query';
import type { LibraryListResponse, RecentlySavedResponse } from '@nevarro/api-client';
import { useApi } from './api-context.js';

export function libraryQueryKey(limit?: number): QueryKey {
  return limit === undefined ? ['issues', 'library'] : ['issues', 'library', limit];
}

/** The Kept shelf: editions filed deliberately, newest first. */
export function useLibrary(limit = 50) {
  const api = useApi();
  return useQuery({
    queryKey: libraryQueryKey(limit),
    queryFn: () => api.listLibrary({ limit }),
  });
}

/**
 * Keep an edition, optimistically.
 *
 * The card flips to "Kept" the moment it is pressed and rolls back if the write
 * fails — the reader should not be made to wait on a round trip to learn whether
 * a one-click filing worked. Reversal is a separate mutation rather than a
 * deferred commit (the shape `use-undoable-archive` uses): archiving *hides* a
 * row, so deferring it keeps the list honest, whereas keeping is additive and
 * deferring it would leave the card claiming a state the server does not have.
 */
export function useKeepInLibrary() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (issueId: string) => api.addToLibrary(issueId),
    onMutate: async (issueId) => {
      await queryClient.cancelQueries({ queryKey: ['issues', 'recently-saved'] });
      const previous = queryClient.getQueriesData<RecentlySavedResponse>({
        queryKey: ['issues', 'recently-saved'],
      });
      queryClient.setQueriesData<RecentlySavedResponse>(
        { queryKey: ['issues', 'recently-saved'] },
        (data) =>
          data && {
            ...data,
            items: data.items.map((i) => (i.id === issueId ? { ...i, kept: true } : i)),
          },
      );
      return { previous };
    },
    onError: (_err, _issueId, context) => {
      for (const [key, data] of context?.previous ?? []) {
        queryClient.setQueryData(key, data);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: libraryQueryKey() });
      queryClient.invalidateQueries({ queryKey: ['issues', 'recently-saved'] });
    },
  });
}

/** Un-keep — what Undo calls, and what the Kept shelf's remove control calls. */
export function useRemoveFromLibrary() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (issueId: string) => api.removeFromLibrary(issueId),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: libraryQueryKey() });
      queryClient.invalidateQueries({ queryKey: ['issues', 'recently-saved'] });
    },
  });
}

export type { LibraryListResponse };
