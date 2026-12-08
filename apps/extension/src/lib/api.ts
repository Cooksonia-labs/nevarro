import { createApiClient, type ApiClient } from '@nevarro/api-client';
import { clearAuth, getAuth, getSettings } from './storage.js';

export async function buildClient(): Promise<ApiClient> {
  const { apiBaseUrl } = await getSettings();
  return createApiClient({
    baseUrl: apiBaseUrl,
    credentials: 'omit',
    async getToken() {
      const auth = await getAuth();
      return auth?.token ?? null;
    },
    onUnauthorized() {
      void clearAuth();
    },
  });
}

export interface LoginOutcome {
  token: string;
  expiresAt: string;
  userEmail: string;
}

export async function loginAndIssueExtensionToken(
  email: string,
  password: string,
): Promise<LoginOutcome> {
  const { apiBaseUrl } = await getSettings();
  const loginRes = await fetch(`${apiBaseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-client-type': 'mobile' },
    body: JSON.stringify({ email, password }),
  });
  if (!loginRes.ok) {
    throw new Error(`Login failed (${loginRes.status})`);
  }
  const loginBody = (await loginRes.json()) as { token?: string; user: { email: string } };
  if (!loginBody.token) throw new Error('Login returned no token');

  const extRes = await fetch(`${apiBaseUrl}/auth/extension`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${loginBody.token}` },
  });
  if (!extRes.ok) {
    throw new Error(`Extension token exchange failed (${extRes.status})`);
  }
  const extBody = (await extRes.json()) as {
    token: string;
    expiresAt: string;
    user: { email: string };
  };
  return {
    token: extBody.token,
    expiresAt: extBody.expiresAt,
    userEmail: extBody.user.email,
  };
}
