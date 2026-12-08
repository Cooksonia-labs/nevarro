import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { InboxPickVerdict, InboxSuggestion, InboxTopPick } from '@nevarro/api-client';
import { useApi } from './api-context.js';

export const INBOX_TOP_PICK_KEY = ['inbox', 'top-pick'] as const;
export const INBOX_SUGGESTIONS_KEY = ['inbox', 'suggestions'] as const;

/** The inbox taste agent's current pick (or null on cold start / empty inbox). */
export function useTopPick() {
  const api = useApi();
  return useQuery<InboxTopPick | null>({
    queryKey: INBOX_TOP_PICK_KEY,
    queryFn: () => api.getInboxTopPick(),
  });
}

/** The browsable "Suggestions" list — unread issues the taste model backs,
 *  ranked best-first. Empty on cold start / empty inbox. */
export function useSuggestions(limit?: number) {
  const api = useApi();
  return useQuery<InboxSuggestion[]>({
    queryKey: [...INBOX_SUGGESTIONS_KEY, limit ?? null],
    queryFn: () => api.getInboxSuggestions(limit),
  });
}

export function useTopPickFeedback() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<void, Error, { issueId: string; verdict: InboxPickVerdict }>({
    mutationFn: ({ issueId, verdict }) => api.sendInboxTopPickFeedback(issueId, verdict),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: INBOX_TOP_PICK_KEY });
      void queryClient.invalidateQueries({ queryKey: INBOX_SUGGESTIONS_KEY });
    },
  });
}
