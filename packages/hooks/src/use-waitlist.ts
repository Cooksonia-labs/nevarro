import { useMutation } from '@tanstack/react-query';
import { useApi } from './api-context.js';

/**
 * Join the pre-launch waitlist. Resolves with `{ created }` — false when the
 * email was already on the list — so the page can show the right confirmation.
 * Idempotent server-side; a repeat submit never rejects on a duplicate.
 */
export function useJoinWaitlist() {
  const api = useApi();
  return useMutation({
    mutationFn: (input: { email: string; source?: string; metadata?: Record<string, string> }) =>
      api.joinWaitlist(input.email, input.source, input.metadata),
  });
}
