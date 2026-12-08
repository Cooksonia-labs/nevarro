import * as SecureStore from 'expo-secure-store';
import Constants from 'expo-constants';
import { createApiClient, type ApiClient } from '@nevarro/api-client';
import type { QueryClient } from '@tanstack/react-query';

export const AUTH_TOKEN_KEY = 'flimsi_session_token';

function resolveBaseUrl(): string {
  const fromExtra = (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl;
  return fromExtra ?? 'http://localhost:3000';
}

/** Public base URL of the API, e.g. for a WebView that loads an authed URL. */
export function getApiBaseUrl(): string {
  return resolveBaseUrl();
}

export async function persistAuthToken(token: string | null): Promise<void> {
  if (token === null) {
    await SecureStore.deleteItemAsync(AUTH_TOKEN_KEY);
  } else {
    await SecureStore.setItemAsync(AUTH_TOKEN_KEY, token);
  }
}

export async function readAuthToken(): Promise<string | null> {
  return SecureStore.getItemAsync(AUTH_TOKEN_KEY);
}

export function createMobileApiClient(queryClient: QueryClient): ApiClient {
  return createApiClient({
    baseUrl: resolveBaseUrl(),
    credentials: 'omit',
    getToken: () => readAuthToken(),
    onUnauthorized: () => {
      queryClient.setQueryData(['auth', 'me'], null);
    },
  });
}
