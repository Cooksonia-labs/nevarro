import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { AuthUser } from '@nevarro/api-client';
import { useApi } from './api-context.js';

/**
 * Claim or change the account's unique username. Invalidates the `/auth/me`
 * cache so the settings row reflects the new handle without a manual refetch.
 * Errors (409 taken / 400 invalid) surface to the caller to render inline.
 */
export function useUpdateUsername() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<AuthUser, Error, string>({
    mutationFn: (username) => api.updateUsername(username),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
    },
  });
}
