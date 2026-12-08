import { createApiClient, type ApiClient } from '@nevarro/api-client';
import type { QueryClient } from '@tanstack/react-query';
import { API_BASE } from './config';

export function createWebApiClient(queryClient: QueryClient): ApiClient {
  return createApiClient({
    baseUrl: API_BASE,
    onUnauthorized: (path) => {
      // Only `/auth/me` is authoritative for "logged out". A stray 401 from any
      // other endpoint — e.g. a transient backend hiccup as the reading-Home
      // space's data queries fire on navigation — must NOT nuke the whole
      // session and bounce us to /login. Re-verify against `/auth/me` instead:
      // a still-valid session survives the one failed request; a genuinely
      // expired one resolves to null and logs out. (Clearing on the `/auth/me`
      // 401 doesn't trigger a refetch, so there's no loop.)
      if (path === '/auth/me') {
        queryClient.setQueryData(['auth', 'me'], null);
      } else {
        void queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
      }
    },
  });
}
