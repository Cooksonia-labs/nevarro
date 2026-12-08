import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { QueryKey } from '@tanstack/react-query';
import type {
  DigestPreference,
  DigestPreferencePatch,
  DigestPreview,
  SavedDigestPreview,
} from '@nevarro/api-client';
import { useApi } from './api-context.js';

export function digestPreferenceQueryKey(): QueryKey {
  return ['settings', 'digest'];
}
export function digestPreviewQueryKey(): QueryKey {
  return ['digest', 'preview'];
}

export function useDigestPreference() {
  const api = useApi();
  return useQuery<DigestPreference>({
    queryKey: digestPreferenceQueryKey(),
    queryFn: () => api.getDigestPreference(),
    refetchOnWindowFocus: false,
  });
}

export function useUpdateDigestPreference() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<DigestPreference, Error, DigestPreferencePatch>({
    mutationFn: (patch) => api.updateDigestPreference(patch),
    onSuccess: (prefs) => {
      queryClient.setQueryData(digestPreferenceQueryKey(), prefs);
      queryClient.invalidateQueries({ queryKey: digestPreviewQueryKey() });
      queryClient.invalidateQueries({ queryKey: savedDigestPreviewQueryKey() });
    },
  });
}

export function useDigestPreview() {
  const api = useApi();
  return useQuery<DigestPreview>({
    queryKey: digestPreviewQueryKey(),
    queryFn: () => api.getDigestPreview(),
    refetchOnWindowFocus: false,
  });
}

export function savedDigestPreviewQueryKey(): QueryKey {
  return ['digest', 'saved', 'preview'];
}

/** Rendered preview of the weekly saved-issues email. */
export function useSavedDigestPreview() {
  const api = useApi();
  return useQuery<SavedDigestPreview>({
    queryKey: savedDigestPreviewQueryKey(),
    queryFn: () => api.getSavedDigestPreview(),
    refetchOnWindowFocus: false,
  });
}
