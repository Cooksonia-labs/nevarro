import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { NewsletterRequestItem, SubmitNewsletterRequestInput } from '@nevarro/api-client';
import { useApi } from './api-context.js';

/** Request a newsletter Nevarro doesn't yet carry (queues it for onboarding). */
export function useRequestNewsletter() {
  const api = useApi();
  return useMutation<{ id: string }, Error, SubmitNewsletterRequestInput>({
    mutationFn: (input) => api.requestNewsletter(input),
  });
}

export const ADMIN_NEWSLETTER_REQUESTS_KEY = ['admin', 'newsletter-requests'] as const;

/** Admin: the newsletter-request review queue (unhandled first). */
export function useAdminNewsletterRequests() {
  const api = useApi();
  return useQuery<NewsletterRequestItem[]>({
    queryKey: ADMIN_NEWSLETTER_REQUESTS_KEY,
    queryFn: async () => (await api.listNewsletterRequests()).items,
  });
}

/** Admin: flip a request's handled flag; refreshes the list on success. */
export function useSetNewsletterRequestHandled() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<void, Error, { id: string; handled: boolean }>({
    mutationFn: ({ id, handled }) => api.setNewsletterRequestHandled(id, handled),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ADMIN_NEWSLETTER_REQUESTS_KEY });
    },
  });
}
