import { useQuery } from '@tanstack/react-query';
import type { QueryKey } from '@tanstack/react-query';
import type {
  IntelligenceFeedResponse,
  IntelligenceItem,
  ListIntelligenceParams,
} from '@nevarro/api-client';
import { useApi } from './api-context.js';

/**
 * The intelligence feed — AI insights over the editions you subscribe to.
 *
 * Note the feed endpoint answers 200 with `configured: false` when the pipeline
 * is switched off rather than erroring, so callers distinguish "nothing to show
 * yet" from "this broke" without inspecting an error.
 */

export function intelligenceQueryKey(params?: ListIntelligenceParams): QueryKey {
  return ['intelligence', params ?? {}];
}

export function issueInsightQueryKey(issueId: string): QueryKey {
  return ['intelligence', 'issue', issueId];
}

export function useIntelligenceFeed(
  params?: ListIntelligenceParams,
  options?: { enabled?: boolean },
) {
  const api = useApi();
  return useQuery<IntelligenceFeedResponse>({
    queryKey: intelligenceQueryKey(params),
    queryFn: () => api.listIntelligence(params),
    enabled: options?.enabled ?? true,
  });
}

export function useIssueInsight(issueId: string | null, options?: { enabled?: boolean }) {
  const api = useApi();
  return useQuery<IntelligenceItem>({
    queryKey: issueInsightQueryKey(issueId ?? ''),
    queryFn: () => api.getIssueInsight(issueId!),
    enabled: (options?.enabled ?? true) && Boolean(issueId),
  });
}
