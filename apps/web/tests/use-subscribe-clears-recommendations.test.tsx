import { describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createApiClient } from '@nevarro/api-client';
import type { ListRecommendationsResponse, Recommendation } from '@nevarro/api-client';
import {
  ApiProvider,
  createQueryClient,
  recommendationsQueryKey,
  useSubscribe,
} from '@nevarro/hooks';
import type { ReactNode } from 'react';

/**
 * Subscribing has to take the newsletter off the "For you" board.
 *
 * It used to do the opposite, deliberately: `useSubscribe` skipped
 * `['recommendations']` so the card could flip to a "Subscribed" chip in place,
 * on the reasoning that "the server excludes subscribed senders on next
 * rebuild". Nothing ever triggered that rebuild, so the board accumulated
 * publications the reader already had until a full page reload.
 *
 * This drives the real hook against a fake fetch rather than mocking
 * `@nevarro/hooks` — the behaviour under test *is* the hook's cache handling, and
 * a mocked module would keep passing however the hook was written.
 */

function recommendation(senderId: string, domain: string): Recommendation {
  return {
    senderId,
    sender: {
      id: senderId,
      fromName: domain,
      fromEmail: `hello@${domain}`,
      domain,
      category: null,
    },
    isEditorial: false,
    editorialBlurb: null,
    score: 1,
    components: { cf: 1, content: 0, editorial: 0, popularity: 0 },
  };
}

const BOARD: ListRecommendationsResponse = {
  items: [
    recommendation('snd_1', 'stratechery.com'),
    recommendation('snd_2', 'astralcodexten.com'),
  ],
};

function subscribeFetch(outcome: 'ok' | 'fail' = 'ok'): typeof fetch {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('/subscriptions/subscribe')) {
      if (outcome === 'fail') {
        return new Response(JSON.stringify({ message: 'nope' }), {
          status: 500,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ sourceId: 'src_1', domain: 'stratechery.com' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
}

function harness(outcome: 'ok' | 'fail' = 'ok') {
  const queryClient = createQueryClient();
  const client = createApiClient({ baseUrl: 'http://test', fetch: subscribeFetch(outcome) });
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <ApiProvider client={client}>{children}</ApiProvider>
      </QueryClientProvider>
    );
  }
  return { queryClient, Wrapper };
}

function boardAt(queryClient: ReturnType<typeof createQueryClient>, key: readonly unknown[]) {
  return queryClient.getQueryData<ListRecommendationsResponse>(key)?.items.map((r) => r.senderId);
}

describe('useSubscribe → recommendations', () => {
  it('drops the subscribed sender from every cached board variant', async () => {
    const { queryClient, Wrapper } = harness();
    // The key carries `limit` and `onboarding`, so the surface and the
    // onboarding suggestions are *different* cache entries for the same board.
    // A single-key write would fix one and leave the other stale.
    const main = recommendationsQueryKey();
    const onboarding = recommendationsQueryKey(3, true);
    queryClient.setQueryData(main, BOARD);
    queryClient.setQueryData(onboarding, BOARD);

    const { result } = renderHook(() => useSubscribe(), { wrapper: Wrapper });
    result.current.mutate({ senderId: 'snd_1' });

    await waitFor(() => {
      expect(boardAt(queryClient, main)).toEqual(['snd_2']);
      expect(boardAt(queryClient, onboarding)).toEqual(['snd_2']);
    });
  });

  it('matches on domain when the subscribe carries no senderId', async () => {
    // The catalog path sends `{newsletterId, name, domain}` — no sender id — and
    // a source is 1:1 with its sender, so the same publication must still go.
    const { queryClient, Wrapper } = harness();
    const key = recommendationsQueryKey();
    queryClient.setQueryData(key, BOARD);

    const { result } = renderHook(() => useSubscribe(), { wrapper: Wrapper });
    result.current.mutate({
      newsletterId: 'cat_1',
      name: 'Stratechery',
      domain: 'Stratechery.com', // case-insensitive on purpose
    });

    await waitFor(() => expect(boardAt(queryClient, key)).toEqual(['snd_2']));
  });

  it('puts the card back when the subscribe fails', async () => {
    const { queryClient, Wrapper } = harness('fail');
    const key = recommendationsQueryKey();
    queryClient.setQueryData(key, BOARD);

    const { result } = renderHook(() => useSubscribe(), { wrapper: Wrapper });
    result.current.mutate({ senderId: 'snd_1' });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(boardAt(queryClient, key)).toEqual(['snd_1', 'snd_2']);
  });

  it('leaves a board that never held the newsletter alone', async () => {
    const { queryClient, Wrapper } = harness();
    const key = recommendationsQueryKey();
    queryClient.setQueryData(key, { items: [recommendation('snd_9', 'elsewhere.com')] });

    const { result } = renderHook(() => useSubscribe(), { wrapper: Wrapper });
    result.current.mutate({ senderId: 'snd_1' });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(boardAt(queryClient, key)).toEqual(['snd_9']);
  });
});

/**
 * Discover's People/Publications rails are fed by `useEntitySearch`, a
 * *different* query from the newsletter list below them (`['entity-search', q]`
 * vs `['newsletter-search', q]`). Only the second was invalidated, so a
 * subscribe refreshed the list and left the rails serving the pre-subscribe
 * answer for the rest of the session.
 */
describe('useSubscribe → discovery caches', () => {
  const stale = (queryClient: ReturnType<typeof createQueryClient>, key: readonly unknown[]) =>
    queryClient.getQueryState(key)?.isInvalidated;

  it('invalidates entity search alongside the newsletter list', async () => {
    const { queryClient, Wrapper } = harness();
    queryClient.setQueryData(['entity-search', 'lenny'], []);
    queryClient.setQueryData(['newsletter-search', 'lenny'], []);

    const { result } = renderHook(() => useSubscribe(), { wrapper: Wrapper });
    result.current.mutate({ senderId: 'snd_1' });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(stale(queryClient, ['entity-search', 'lenny'])).toBe(true);
    expect(stale(queryClient, ['newsletter-search', 'lenny'])).toBe(true);
  });

  /**
   * The negative control. Without it a blanket `invalidateQueries()` — which
   * would re-run every live query in the app on every subscribe — would satisfy
   * the assertion above.
   */
  it('does not invalidate unrelated caches', async () => {
    const { queryClient, Wrapper } = harness();
    queryClient.setQueryData(['entity-search', 'lenny'], []);
    queryClient.setQueryData(['popular-creators', 24], []);

    const { result } = renderHook(() => useSubscribe(), { wrapper: Wrapper });
    result.current.mutate({ senderId: 'snd_1' });

    await waitFor(() => expect(stale(queryClient, ['entity-search', 'lenny'])).toBe(true));
    expect(stale(queryClient, ['popular-creators', 24])).toBe(false);
  });
});
