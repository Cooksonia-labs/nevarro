import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AlertFollow, NotificationList } from '@nevarro/api-client';

/**
 * Discovery alerts + notifications, served by the Python search service (same
 * origin as the "Add new" search). Follow a query+region, get a notification
 * when a newsletter matches. Cross-origin, so every call sends credentials so
 * the shared `flimsi_session` cookie rides along.
 */
export interface UseDiscoveryAlertsOptions {
  fetchImpl?: typeof fetch;
  baseUrl: string;
}

const baseOf = (o: UseDiscoveryAlertsOptions) => o.baseUrl;
const fetchOf = (o: UseDiscoveryAlertsOptions) => o.fetchImpl ?? fetch;

export const alertFollowsQueryKey = () => ['discovery-alerts'] as const;
export const discoveryNotificationsQueryKey = () => ['discovery-notifications'] as const;

export function useAlertFollows(options: UseDiscoveryAlertsOptions) {
  return useQuery<AlertFollow[]>({
    queryKey: alertFollowsQueryKey(),
    queryFn: async () => {
      const res = await fetchOf(options)(`${baseOf(options)}/alerts`, { credentials: 'include' });
      if (!res.ok) throw new Error(`alerts failed: ${res.status}`);
      return (await res.json()) as AlertFollow[];
    },
    staleTime: 30_000,
  });
}

export function useDiscoveryNotifications(options: UseDiscoveryAlertsOptions) {
  return useQuery<NotificationList>({
    queryKey: discoveryNotificationsQueryKey(),
    queryFn: async () => {
      const res = await fetchOf(options)(`${baseOf(options)}/notifications`, {
        credentials: 'include',
      });
      if (!res.ok) throw new Error(`notifications failed: ${res.status}`);
      return (await res.json()) as NotificationList;
    },
    // Light polling so new matches surface in the bell without a manual refresh.
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
}

export function useCreateAlertFollow(options: UseDiscoveryAlertsOptions) {
  const queryClient = useQueryClient();
  return useMutation<AlertFollow, Error, { query: string; region?: string | undefined }>({
    mutationFn: async (body) => {
      const res = await fetchOf(options)(`${baseOf(options)}/alerts`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`create alert failed: ${res.status}`);
      return (await res.json()) as AlertFollow;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: alertFollowsQueryKey() });
      queryClient.invalidateQueries({ queryKey: discoveryNotificationsQueryKey() });
    },
  });
}

export function useDeleteAlertFollow(options: UseDiscoveryAlertsOptions) {
  const queryClient = useQueryClient();
  return useMutation<void, Error, string>({
    mutationFn: async (id) => {
      const res = await fetchOf(options)(`${baseOf(options)}/alerts/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      if (!res.ok) throw new Error(`delete alert failed: ${res.status}`);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: alertFollowsQueryKey() }),
  });
}

export function useMarkNotificationsRead(options: UseDiscoveryAlertsOptions) {
  const queryClient = useQueryClient();
  return useMutation<void, Error, string | undefined>({
    mutationFn: async (id) => {
      const res = await fetchOf(options)(`${baseOf(options)}/notifications/read`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: id ?? null }),
      });
      if (!res.ok) throw new Error(`mark read failed: ${res.status}`);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: discoveryNotificationsQueryKey() }),
  });
}
