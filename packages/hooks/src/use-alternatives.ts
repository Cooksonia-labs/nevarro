import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { QueryKey } from '@tanstack/react-query';
import type {
  AlternativeDialogOutcome,
  AlternativesResponse,
  SwapAlternativeResult,
} from '@nevarro/api-client';
import { useApi } from './api-context.js';
import { recommendationsQueryKey } from './use-recommendations.js';
import { subscriptionsQueryKey } from './use-subscriptions.js';

export function alternativesQueryKey(fromSenderId: string, limit?: number): QueryKey {
  return ['alternatives', fromSenderId, { limit: limit ?? 3 }];
}

export function useAlternatives(fromSenderId: string | null, limit?: number) {
  const api = useApi();
  return useQuery<AlternativesResponse>({
    queryKey: alternativesQueryKey(fromSenderId ?? '', limit),
    queryFn: () => api.getAlternatives(fromSenderId!, limit),
    enabled: !!fromSenderId,
  });
}

interface SwapInput {
  fromSenderId: string;
  toSenderId: string;
}

export function useSwapAlternative() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<SwapAlternativeResult, Error, SwapInput>({
    mutationFn: ({ fromSenderId, toSenderId }) => api.swapAlternative(fromSenderId, toSenderId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['issues'] });
      queryClient.invalidateQueries({ queryKey: recommendationsQueryKey() });
      queryClient.invalidateQueries({ queryKey: subscriptionsQueryKey() });
    },
  });
}

interface OutcomeInput {
  fromSenderId: string;
  outcome: AlternativeDialogOutcome;
}

export function useRecordAlternativeOutcome() {
  const api = useApi();
  return useMutation<void, Error, OutcomeInput>({
    mutationFn: ({ fromSenderId, outcome }) => api.recordAlternativeOutcome(fromSenderId, outcome),
  });
}
