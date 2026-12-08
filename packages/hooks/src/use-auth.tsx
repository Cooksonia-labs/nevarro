import { createContext, useCallback, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ApiError,
  type ApiClient,
  type AuthUser,
  type LoginInput,
  type SignupInput,
} from '@nevarro/api-client';
import { useApi } from './api-context.js';

export interface AuthContextValue {
  user: AuthUser | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  login: (input: LoginInput) => Promise<AuthUser>;
  signup: (input: SignupInput) => Promise<AuthUser>;
  logout: () => Promise<void>;
  /** Revoke every token on the account (all devices, the extension), then sign out here. */
  logoutEverywhere: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const ME_QUERY_KEY = ['auth', 'me'] as const;

/** The browser's current IANA zone, or null when `Intl` can't resolve one. */
function detectBrowserTimezone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/**
 * Keep the account's stored timezone in step with the device it's signing in
 * from. Called after login/signup: when the detected browser zone differs from
 * the server's value, push the update and return the refreshed user. Strictly
 * best-effort — a failure here must never block authentication.
 */
async function syncTimezone(api: ApiClient, user: AuthUser): Promise<AuthUser> {
  const tz = detectBrowserTimezone();
  if (!tz || tz === user.timezone) return user;
  try {
    return await api.updateTimezone(tz);
  } catch {
    return user;
  }
}

export interface AuthProviderProps {
  children: ReactNode;
  /**
   * Optional storage hook for token-based auth (mobile). When provided, the
   * AuthProvider writes the token returned by login/signup and clears it on
   * logout. Web leaves this unset and the server-set cookie handles persistence.
   */
  onTokenChange?: (token: string | null) => Promise<void> | void;
}

export function AuthProvider({ children, onTokenChange }: AuthProviderProps) {
  const api = useApi();
  const queryClient = useQueryClient();

  const meQuery = useQuery<AuthUser | null>({
    queryKey: ME_QUERY_KEY,
    queryFn: async () => {
      try {
        return await api.getMe();
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          return null;
        }
        throw err;
      }
    },
    // The global QueryClient sets `retry: false`, but a transient network blip —
    // the API briefly unreachable during a restart/redeploy — must not resolve
    // as "logged out" and bounce us to /login. Retry connection failures a few
    // times (≈4s, covering a dev `tsx watch` restart); a real ApiError
    // (401/4xx/5xx) is authoritative and resolves immediately.
    retry: (failureCount, error) => !(error instanceof ApiError) && failureCount < 5,
    retryDelay: (attempt) => Math.min(2000, 300 * 2 ** attempt),
  });

  useEffect(() => {
    // The api client routes 401s back here so we drop stale state.
    // Caller passes onUnauthorized to createApiClient pointing at this.
  }, [queryClient]);

  const loginMutation = useMutation({
    mutationFn: async (input: LoginInput) => {
      const res = await api.login(input);
      if (res.token && onTokenChange) await onTokenChange(res.token);
      return syncTimezone(api, res.user);
    },
    onSuccess: (user) => queryClient.setQueryData(ME_QUERY_KEY, user),
  });

  const signupMutation = useMutation({
    mutationFn: async (input: SignupInput) => {
      const res = await api.signup(input);
      if (res.token && onTokenChange) await onTokenChange(res.token);
      return syncTimezone(api, res.user);
    },
    onSuccess: (user) => queryClient.setQueryData(ME_QUERY_KEY, user),
  });

  const logoutMutation = useMutation({
    mutationFn: async ({ everywhere }: { everywhere: boolean }) => {
      if (everywhere) await api.logoutEverywhere();
      else await api.logout();
      if (onTokenChange) await onTokenChange(null);
    },
    onSuccess: () => {
      // Drop every cached query, not just `me`. Signing out is an SPA
      // navigation — the page never reloads — so ['issues'], ['subscriptions'],
      // ['stats'] and friends survive into the next session. With the 30s
      // default `staleTime`, someone signing in on the same machine inside that
      // window reads the previous user's data as *fresh*: React Query does not
      // refetch at all, so it renders as settled state rather than a flash.
      // `useDeleteAccount` already clears for exactly this reason.
      queryClient.clear();
      queryClient.setQueryData(ME_QUERY_KEY, null);
    },
  });

  const login = useCallback(
    (input: LoginInput) => loginMutation.mutateAsync(input),
    [loginMutation],
  );
  const signup = useCallback(
    (input: SignupInput) => signupMutation.mutateAsync(input),
    [signupMutation],
  );
  const logout = useCallback(
    () => logoutMutation.mutateAsync({ everywhere: false }),
    [logoutMutation],
  );
  const logoutEverywhere = useCallback(
    () => logoutMutation.mutateAsync({ everywhere: true }),
    [logoutMutation],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user: meQuery.data ?? null,
      isLoading: meQuery.isLoading,
      isAuthenticated: !!meQuery.data,
      login,
      signup,
      logout,
      logoutEverywhere,
    }),
    [meQuery.data, meQuery.isLoading, login, signup, logout, logoutEverywhere],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside <AuthProvider>');
  }
  return ctx;
}

/**
 * Auth state when a provider is present, otherwise null.
 *
 * For components that render both inside and outside the app shell — the
 * marketing pricing cards are the reason this exists: they show "Upgrade" to a
 * signed-in Free user and a signup link to a visitor, but they also render in
 * tests and on public routes with no `AuthProvider` above them, where `useAuth`
 * would throw. Prefer `useAuth` anywhere the provider is guaranteed.
 */
export function useOptionalAuth(): AuthContextValue | null {
  return useContext(AuthContext);
}

export function authQueryKey(): readonly unknown[] {
  return ME_QUERY_KEY;
}
