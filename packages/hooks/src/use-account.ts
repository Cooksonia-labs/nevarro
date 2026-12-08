import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { DeleteAccountInput } from '@nevarro/api-client';
import { useApi } from './api-context.js';
import { authQueryKey } from './use-auth.js';

/**
 * Permanently delete the current account. On success the server has already
 * removed the user (cascading their data) and cleared the session cookie, so we
 * null out the cached `me` query and drop the rest of the cache — the app then
 * treats the visitor as logged out. The caller navigates away.
 */
export function useDeleteAccount() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<void, Error, DeleteAccountInput>({
    mutationFn: (input) => api.deleteAccount(input),
    onSuccess: () => {
      queryClient.setQueryData(authQueryKey(), null);
      queryClient.clear();
    },
  });
}
