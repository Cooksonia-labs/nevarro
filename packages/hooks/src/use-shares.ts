import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { QueryKey } from '@tanstack/react-query';
import type {
  CreateShareInput,
  CreateShareResponse,
  EmailShareInput,
  EmailShareResponse,
  ListSharesResponse,
  PublicShareResponse,
  RevokeShareResponse,
  SendShareResponse,
} from '@nevarro/api-client';
import { useApi } from './api-context.js';
import { issueDetailQueryKey } from './use-issues.js';

export function publicShareQueryKey(token: string): QueryKey {
  return ['shares', 'public', token];
}

export function usePublicShare(token: string | undefined) {
  const api = useApi();
  return useQuery<PublicShareResponse, Error>({
    queryKey: publicShareQueryKey(token ?? ''),
    queryFn: () => api.getPublicShare(token as string),
    enabled: !!token,
    retry: false,
  });
}

export const mySharesQueryKey: QueryKey = ['shares', 'mine'];

/** Every link the signed-in user has shared, newest first — including dead ones. */
export function useMyShares() {
  const api = useApi();
  return useQuery<ListSharesResponse, Error>({
    queryKey: mySharesQueryKey,
    queryFn: () => api.listShares(),
  });
}

/**
 * Kill a share link. Invalidates the list so the row flips to `revoked`
 * immediately rather than leaving the user staring at a link they just killed
 * still labelled active — the one moment where a stale cache is genuinely
 * alarming.
 */
export function useRevokeShare() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<RevokeShareResponse, Error, string>({
    mutationFn: (token) => api.revokeShare(token),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: mySharesQueryKey });
    },
  });
}

export function useCreateShare(issueId?: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<CreateShareResponse, Error, CreateShareInput>({
    mutationFn: (input) => api.createShare(input),
    onSuccess: () => {
      if (issueId) {
        queryClient.invalidateQueries({ queryKey: issueDetailQueryKey(issueId) });
      }
      // A new link belongs in the user's list straight away.
      queryClient.invalidateQueries({ queryKey: mySharesQueryKey });
    },
  });
}

export function useEmailShare() {
  const api = useApi();
  return useMutation<EmailShareResponse, Error, EmailShareInput>({
    mutationFn: (input) => api.emailShare(input),
  });
}

/**
 * Unified "send to a friend" — in-app delivery for Nevarro users, the share
 * email otherwise. Same input shape as the plain email share.
 */
export function useSendShare() {
  const api = useApi();
  return useMutation<SendShareResponse, Error, EmailShareInput>({
    mutationFn: (input) => api.sendShare(input),
  });
}
