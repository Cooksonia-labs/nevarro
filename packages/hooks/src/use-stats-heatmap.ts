import { useQuery } from '@tanstack/react-query';
import type { QueryKey } from '@tanstack/react-query';
import type { ReadingHeatmapResponse, StatsRange } from '@nevarro/api-client';
import { useApi } from './api-context.js';

export function readingHeatmapQueryKey(range: StatsRange): QueryKey {
  return ['stats', 'heatmap', range];
}

export function useReadingHeatmap(range: StatsRange) {
  const api = useApi();
  return useQuery<ReadingHeatmapResponse>({
    queryKey: readingHeatmapQueryKey(range),
    queryFn: () => api.getReadingHeatmap(range),
  });
}
