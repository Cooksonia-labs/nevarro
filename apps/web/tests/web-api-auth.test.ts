import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { createWebApiClient } from '../src/lib/api';

const realFetch = globalThis.fetch;

function respond401(): Response {
  return new Response('{"message":"unauthorized"}', {
    status: 401,
    headers: { 'content-type': 'application/json' },
  });
}

describe('createWebApiClient — 401 handling', () => {
  let queryClient: QueryClient;
  let setSpy: ReturnType<typeof vi.spyOn>;
  let invalidateSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    queryClient = new QueryClient();
    setSpy = vi.spyOn(queryClient, 'setQueryData');
    invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue(undefined);
    globalThis.fetch = vi.fn(async () => respond401());
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    vi.restoreAllMocks();
  });

  it('logs out (clears the me cache) when the /auth/me probe itself returns 401', async () => {
    const client = createWebApiClient(queryClient);

    await expect(client.getMe()).rejects.toBeDefined();

    expect(setSpy).toHaveBeenCalledWith(['auth', 'me'], null);
    expect(invalidateSpy).not.toHaveBeenCalled();
  });

  it('does NOT log out on a stray 401 from another endpoint — it re-verifies /auth/me', async () => {
    const client = createWebApiClient(queryClient);

    // A data endpoint hiccuping with 401 (as happens when the home space's
    // queries fire on navigation) must not nuke the session outright.
    await expect(client.getNotificationPreference()).rejects.toBeDefined();

    expect(setSpy).not.toHaveBeenCalledWith(['auth', 'me'], null);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['auth', 'me'] });
  });
});
