import { useQuery } from '@tanstack/react-query';
import type { NewsletterAboutParams, NewsletterAboutResponse } from '@nevarro/api-client';
import { useApi } from './api-context.js';

export const NEWSLETTER_ABOUT_KEY = ['newsletter', 'about'] as const;

/**
 * The AI "what is this newsletter" blurb for the discovery info card. Only
 * fetched while `enabled` (the card is open), keyed by domain, and cached for
 * the session — hovering the same result again is instant, and the first hover
 * of a newsletter is the only one that costs a model call. Never throws for the
 * caller: the response carries its own `unconfigured`/`unavailable` status so
 * the card degrades to catalog facts without an error state.
 */
export function useNewsletterAbout(params: NewsletterAboutParams, enabled: boolean) {
  const api = useApi();
  return useQuery<NewsletterAboutResponse>({
    queryKey: [...NEWSLETTER_ABOUT_KEY, params.domain.toLowerCase()],
    queryFn: () => api.getNewsletterAbout(params),
    enabled: enabled && params.domain.length > 0,
    staleTime: Infinity,
    gcTime: 60 * 60 * 1000,
    retry: false,
  });
}
