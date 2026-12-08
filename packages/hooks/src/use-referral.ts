import { useQuery } from '@tanstack/react-query';
import { useApi } from './api-context.js';

/**
 * How many people have signed up with the current user's referral link.
 * Drives the "Referrals so far" row in Settings.
 */
export function useReferralCount() {
  const api = useApi();
  return useQuery<{ count: number }>({
    queryKey: ['auth', 'referrals'],
    queryFn: () => api.getReferralCount(),
  });
}
