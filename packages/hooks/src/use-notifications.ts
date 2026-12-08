import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { NotificationPreference } from '@nevarro/api-client';
import { useApi } from './api-context.js';

const NOTIFICATION_PREF_KEY = ['settings', 'notifications'] as const;

export function useNotificationPreference() {
  const api = useApi();
  return useQuery<NotificationPreference>({
    queryKey: NOTIFICATION_PREF_KEY,
    queryFn: () => api.getNotificationPreference(),
  });
}

export function useUpdateNotificationPreference() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<NotificationPreference, Error, NotificationPreference>({
    mutationFn: (patch) => api.updateNotificationPreference(patch),
    onSuccess: (data) => queryClient.setQueryData(NOTIFICATION_PREF_KEY, data),
  });
}
