import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  MasterSenderItem,
  RegisterMasterSenderInput,
  RegisterMasterSenderResponse,
} from '@nevarro/api-client';
import { useApi } from './api-context.js';

export const ADMIN_MASTER_SENDERS_KEY = ['admin', 'master-senders'] as const;

/** Admin: senders Nevarro carries via the master ingest address (newest first). */
export function useMasterSenders() {
  const api = useApi();
  return useQuery<MasterSenderItem[]>({
    queryKey: ADMIN_MASTER_SENDERS_KEY,
    queryFn: async () => (await api.listMasterSenders()).items,
  });
}

/** Admin: register a master sender; refreshes the list on success. */
export function useRegisterMasterSender() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<RegisterMasterSenderResponse, Error, RegisterMasterSenderInput>({
    mutationFn: (input) => api.registerMasterSender(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ADMIN_MASTER_SENDERS_KEY });
    },
  });
}
