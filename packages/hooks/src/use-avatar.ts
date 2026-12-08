import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { AuthUser } from '@nevarro/api-client';
import { useApi } from './api-context.js';

/**
 * Profile-picture mutations. Both invalidate the `/auth/me` cache so the
 * header chip and settings preview pick up the new avatar without a manual
 * refetch.
 */
export function useUpdateAvatar() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<AuthUser, Error, string>({
    mutationFn: (dataUrl) => api.updateAvatar(dataUrl),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
    },
  });
}

export function useRemoveAvatar() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<AuthUser, Error, void>({
    mutationFn: () => api.removeAvatar(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
    },
  });
}
