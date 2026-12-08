import { useQuery } from '@tanstack/react-query';
import type { QueryKey } from '@tanstack/react-query';
import type { StatsResponse } from '@nevarro/api-client';
import { useApi } from './api-context.js';

export function statsQueryKey(): QueryKey {
  return ['stats'];
}

export function useStats() {
  const api = useApi();
  return useQuery<StatsResponse>({
    queryKey: statsQueryKey(),
    queryFn: () => api.getStats(),
  });
}
