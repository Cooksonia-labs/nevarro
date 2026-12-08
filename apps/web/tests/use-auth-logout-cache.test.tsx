import { describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createApiClient } from '@nevarro/api-client';
import {
  ApiProvider,
  AuthProvider,
  authQueryKey,
  createQueryClient,
  useAuth,
} from '@nevarro/hooks';
import type { ReactNode } from 'react';

/**
 * Signing out has to empty the query cache, not just null `me`.
 *
 * Logout is an SPA navigation — the page never reloads — so every other cached
 * query outlives the session. The default `staleTime` is 30s, so the next
 * person to sign in on the same machine inside that window reads the previous
 * user's data as *fresh*: React Query does not refetch, and it renders as
 * settled state rather than a flash. That is a cross-user leak on any shared
 * or kiosk machine.
 *
 * This drives the real `AuthProvider` against a fake fetch rather than mocking
 * `@nevarro/hooks`, because the defect lives in the hook itself — a mocked
 * module would have kept passing.
 */

const ME = {
  id: 'u_1',
  email: 'first@example.com',
  name: 'First',
  onboardingStep: 3,
  timezone: 'UTC',
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** Answers `/auth/me` with a signed-in user and `/auth/logout` with 204. */
function sessionFetch(): typeof fetch {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('/auth/logout')) return new Response(null, { status: 204 });
    if (url.includes('/auth/me')) return jsonResponse(200, ME);
    return jsonResponse(200, {});
  }) as unknown as typeof fetch;
}

function harness() {
  const queryClient = createQueryClient();
  const client = createApiClient({ baseUrl: 'http://test', fetch: sessionFetch() });
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <ApiProvider client={client}>
          <AuthProvider>{children}</AuthProvider>
        </ApiProvider>
      </QueryClientProvider>
    );
  }
  return { queryClient, Wrapper };
}

describe('logout', () => {
  it('drops every cached query, not just the session', async () => {
    const { queryClient, Wrapper } = harness();

    const { result } = renderHook(() => useAuth(), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true));

    // Stand in for the signed-in surfaces the first user visited.
    queryClient.setQueryData(['issues', { filter: 'inbox' }], [{ id: 'i_1' }]);
    queryClient.setQueryData(['subscriptions'], [{ id: 's_1' }]);
    queryClient.setQueryData(['stats'], { reads: 42 });

    await result.current.logout();

    await waitFor(() => {
      expect(queryClient.getQueryData(['issues', { filter: 'inbox' }])).toBeUndefined();
      expect(queryClient.getQueryData(['subscriptions'])).toBeUndefined();
      expect(queryClient.getQueryData(['stats'])).toBeUndefined();
    });
  });

  it('leaves the session explicitly null so the next render is signed out', async () => {
    const { queryClient, Wrapper } = harness();

    const { result } = renderHook(() => useAuth(), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true));

    await result.current.logout();

    // Null, not merely absent: `clear()` runs first, so an absent value here
    // would mean the cache wipe had discarded the signed-out marker too.
    expect(queryClient.getQueryData(authQueryKey())).toBeNull();
  });
});
