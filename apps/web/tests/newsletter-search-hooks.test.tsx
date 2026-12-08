/**
 * The discovery search hooks themselves, against a stubbed fetch.
 *
 * Deliberately NOT mocked the way `NewsletterDiscover.test.tsx` mocks them —
 * that suite replaces `@nevarro/hooks` wholesale, so it cannot see any of the
 * behaviour here. These render the real `useQuery` wiring, which is where the
 * previous-data hold, the abort signal and the cache write actually live.
 */
import { describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  DISCOVER_LIMIT,
  newsletterSearchQueryKey,
  useNewsletterSearch,
  useNewsletterSubscription,
} from '@nevarro/hooks';
import type { NewsletterSearchResult } from '@nevarro/api-client';

const BASE = 'https://search.test';

function result(id: string, subscribed = false): NewsletterSearchResult {
  return {
    id,
    name: id,
    domain: `${id}.com`,
    signupUrl: `https://${id}.com`,
    description: '',
    category: 'general',
    subscribers: 0,
    subscribed,
  } as NewsletterSearchResult;
}

function wrapper(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

function freshClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

function jsonResponse(results: NewsletterSearchResult[]) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ query: '', count: results.length, results, liveStatus: 'ok' }),
  } as unknown as Response;
}

describe('useNewsletterSearch', () => {
  it('asks for the page size the panel renders, not "everything"', async () => {
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      calls.push(url);
      return jsonResponse([result('a')]);
    }) as unknown as typeof fetch;

    const client = freshClient();
    const { result: hook } = renderHook(
      () => useNewsletterSearch('finance', { baseUrl: BASE, fetchImpl }),
      { wrapper: wrapper(client) },
    );

    await waitFor(() => expect(hook.current.data).toBeDefined());
    expect(calls[0]).toContain(`limit=${DISCOVER_LIMIT}`);
    expect(calls[0]).not.toContain('limit=200');
  });

  it('holds the previous results while the next query loads', async () => {
    // The regression this exists for: every settled term is a new queryKey, so
    // without `placeholderData` the panel's `data` goes undefined between terms
    // and the whole list blanks to skeletons mid-type. A fast response still
    // reads as a stall.
    let release: (() => void) | undefined;
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.includes('finance')) return jsonResponse([result('money-stuff')]);
      await new Promise<void>((r) => {
        release = r;
      });
      return jsonResponse([result('sidebar')]);
    }) as unknown as typeof fetch;

    const client = freshClient();
    const { result: hook, rerender } = renderHook(
      ({ q }: { q: string }) => useNewsletterSearch(q, { baseUrl: BASE, fetchImpl }),
      { wrapper: wrapper(client), initialProps: { q: 'finance' } },
    );

    await waitFor(() => expect(hook.current.data).toHaveLength(1));
    expect(hook.current.data?.[0]?.id).toBe('money-stuff');

    rerender({ q: 'design' });

    // Mid-flight on the NEW query: the old results are still on screen.
    await waitFor(() => expect(hook.current.isFetching).toBe(true));
    expect(hook.current.data, 'the list blanked between terms').toBeDefined();
    expect(hook.current.data?.[0]?.id).toBe('money-stuff');

    await act(async () => {
      release?.();
    });
    await waitFor(() => expect(hook.current.data?.[0]?.id).toBe('sidebar'));
  });

  it('aborts the request for a query the user has moved on from', async () => {
    // Three live-crawling calls fire per settled term and none were cancellable,
    // so abandoned keystrokes kept competing for bandwidth and for the service's
    // upstream budget.
    const signals: AbortSignal[] = [];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.signal) signals.push(init.signal);
      if (url.includes('design')) return jsonResponse([result('sidebar')]);
      return new Promise<Response>(() => {}); // never settles
    }) as unknown as typeof fetch;

    const client = freshClient();
    const { rerender } = renderHook(
      ({ q }: { q: string }) => useNewsletterSearch(q, { baseUrl: BASE, fetchImpl }),
      { wrapper: wrapper(client), initialProps: { q: 'finance' } },
    );

    await waitFor(() => expect(signals).toHaveLength(1));
    expect(signals[0]?.aborted).toBe(false);

    rerender({ q: 'design' });
    client.cancelQueries({ queryKey: newsletterSearchQueryKey('finance') });

    await waitFor(() => expect(signals[0]?.aborted).toBe(true));
  });
});

describe('useNewsletterSubscription', () => {
  it('flips the badge in the cache instead of re-running the search', async () => {
    // This used to invalidate ['newsletter-search'], refetching every cached
    // discover query — and each of those re-runs the service's live upstream
    // leg. One Subscribe click cost a full re-search to change one boolean.
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200 }) as Response);

    const client = freshClient();
    const key = newsletterSearchQueryKey('finance');
    client.setQueryData(key, [result('money-stuff'), result('sidebar')]);

    const { result: hook } = renderHook(
      () => useNewsletterSubscription({ baseUrl: BASE, fetchImpl: fetchImpl as typeof fetch }),
      { wrapper: wrapper(client) },
    );

    await act(async () => {
      await hook.current.subscribe.mutateAsync({ id: 'money-stuff' });
    });

    const rows = client.getQueryData<NewsletterSearchResult[]>(key);
    expect(rows?.find((r) => r.id === 'money-stuff')?.subscribed).toBe(true);
    expect(rows?.find((r) => r.id === 'sidebar')?.subscribed).toBe(false);

    // One call: the POST. No refetch of the search behind it.
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fetchImpl).mock.calls[0]?.[0]).toContain('/subscribe');
  });

  it('clears the badge again on unsubscribe', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200 }) as Response);
    const client = freshClient();
    const key = newsletterSearchQueryKey('finance');
    client.setQueryData(key, [result('money-stuff', true)]);

    const { result: hook } = renderHook(
      () => useNewsletterSubscription({ baseUrl: BASE, fetchImpl: fetchImpl as typeof fetch }),
      { wrapper: wrapper(client) },
    );

    await act(async () => {
      await hook.current.unsubscribe.mutateAsync('money-stuff');
    });

    expect(client.getQueryData<NewsletterSearchResult[]>(key)?.[0]?.subscribed).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
