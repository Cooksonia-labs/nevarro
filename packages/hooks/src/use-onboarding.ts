import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { AuthUser } from '@nevarro/api-client';
import { useApi } from './api-context.js';

/**
 * Drives the onboarding-step counter.
 *
 * On success it writes the new step straight into the cached `/auth/me` user
 * **before** invalidating. The write matters: invalidation only schedules a
 * refetch, so a caller that finishes onboarding and navigates immediately would
 * otherwise render the next screen against a user still carrying the old step —
 * and the Home shell reads exactly that field to decide whether first-run is
 * done, so a stale read bounces the user right back into onboarding.
 */
export function useUpdateOnboardingStep() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<{ onboardingStep: number }, Error, number>({
    mutationFn: (step) => api.setOnboardingStep(step),
    onSuccess: ({ onboardingStep }) => {
      queryClient.setQueryData<AuthUser | null>(['auth', 'me'], (prev) =>
        prev ? { ...prev, onboardingStep } : prev,
      );
      queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
    },
  });
}

/**
 * Persists the onboarding topic interests. Invalidates `/auth/me` (so
 * `user.interests` stays fresh) and any recommendation queries, since declared
 * interests re-rank the feed immediately.
 */
export function useUpdateInterests() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<AuthUser, Error, string[]>({
    mutationFn: (interests) => api.updateInterests(interests),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
      queryClient.invalidateQueries({ queryKey: ['recommendations'] });
    },
  });
}
