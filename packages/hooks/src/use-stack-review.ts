/**
 * Stack Review queries — the "what's happening" panel's data.
 *
 * Both endpoints 503 while `ANTHROPIC_API_KEY` is unset on the API, which is the
 * normal state today. Two consequences shape these hooks:
 *
 *   `retry: false` — a 503 here means "not configured", not "try again". Retrying
 *   would fire three requests per stack per page load to learn the same thing.
 *
 *   Consumers render nothing when `data` is absent, which covers the 503 without
 *   inspecting the error at all. The panel is additive, so an unconfigured
 *   install sees the Stacks space exactly as it is today — no empty box, no
 *   error state. (This used to describe an `isReviewUnavailable(query.error)`
 *   helper; no consumer ever called it, so it has been removed rather than left
 *   as a contract nothing honours.)
 *
 * Generation is server-side on first view of a new week, so the first request of
 * the week is genuinely slow. `staleTime` is long because a cached review cannot
 * change until the window rolls over.
 */
import { useQuery } from '@tanstack/react-query';
import type { QueryKey } from '@tanstack/react-query';
import type { StackReview, StacksRollup } from '@nevarro/api-client';
import { useApi } from './api-context.js';

/** A review is immutable within its window — no point refetching it. */
const REVIEW_STALE_MS = 30 * 60 * 1000;

export function stackReviewQueryKey(id: string): QueryKey {
  return ['stacks', id, 'review'];
}

export function stacksRollupQueryKey(): QueryKey {
  return ['stacks', 'review', 'rollup'];
}

/** One stack's review for the current week. Disabled until `id` is set. */
export function useStackReview(id: string, options?: { enabled?: boolean }) {
  const api = useApi();
  return useQuery<StackReview>({
    queryKey: stackReviewQueryKey(id),
    queryFn: () => api.getStackReview(id),
    enabled: (options?.enabled ?? true) && !!id,
    retry: false,
    staleTime: REVIEW_STALE_MS,
  });
}

/** The cross-stack rollup shown atop the Stacks space. */
export function useStacksRollup(options?: { enabled?: boolean }) {
  const api = useApi();
  return useQuery<StacksRollup>({
    queryKey: stacksRollupQueryKey(),
    queryFn: () => api.getStacksRollup(),
    enabled: options?.enabled ?? true,
    retry: false,
    staleTime: REVIEW_STALE_MS,
  });
}
