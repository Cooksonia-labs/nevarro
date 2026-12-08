import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { FeedbackItem, SubmitFeedbackInput, UpdateFeedbackInput } from '@nevarro/api-client';
import { useApi } from './api-context.js';

export const ADMIN_FEEDBACK_KEY = ['admin', 'feedback'] as const;

/**
 * Submit product feedback. Fire-and-forget by design — feedback is a private
 * channel with no submitter-facing tracker, so there is no list to invalidate.
 */
export function useSubmitFeedback() {
  const api = useApi();
  return useMutation<{ id: string }, Error, SubmitFeedbackInput>({
    mutationFn: (input) => api.submitFeedback(input),
  });
}

/** Admin: the full product-feedback review list (unhandled first). */
export function useAdminFeedback() {
  const api = useApi();
  return useQuery<FeedbackItem[]>({
    queryKey: ADMIN_FEEDBACK_KEY,
    queryFn: async () => (await api.listFeedback()).items,
  });
}

/**
 * Admin: update the triage flag, the user-visible status, and/or the reply.
 * Refreshes the admin list on success.
 */
export function useUpdateFeedback() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<void, Error, { id: string } & UpdateFeedbackInput>({
    mutationFn: ({ id, ...input }) => api.updateFeedback(id, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ADMIN_FEEDBACK_KEY });
    },
  });
}
