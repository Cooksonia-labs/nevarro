import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { createApiClient } from '@nevarro/api-client';
import { ApiProvider, AuthProvider, createQueryClient } from '@nevarro/hooks';
import { ResetPasswordPage } from '../src/pages/ResetPassword';

/**
 * This page is the far end of the reset email's button, and since the paste-in
 * fallback panel was removed from that email the button is the *only* way here —
 * a user who lands wrong has nothing to copy instead.
 *
 * What is guarded is the handoff, not the styling: the `token` query parameter
 * the email put in the URL has to reach `POST /auth/reset-password` byte for
 * byte. Everything either side of that seam is already covered — the email's
 * href in `apps/api/tests/password-reset-email.test.ts`, token issue/expiry/
 * single-use in `apps/api/tests/auth.test.ts`. This is the join they don't meet at.
 */

// 43 chars — what `randomBytes(32).toString('base64url')` actually produces.
// A short fixture would not exercise the `_-` characters that make the alphabet
// URL-safe, which is exactly where a stray encode/decode would show up.
const TOKEN = 'Ab3-_xY9zQ1wE2rT4yU6iO8pA0sD5fG7hJ9kL1zX3cV';

function renderResetPassword(search: string) {
  const calls: Array<{ url: string; body: unknown }> = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/auth/me')) return new Response(null, { status: 401 });
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url.endsWith('/auth/reset-password')) {
      return new Response(JSON.stringify({ message: 'ok' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response('{}', { status: 200 });
  });

  const client = createApiClient({ baseUrl: 'http://test', fetch: fetchMock as typeof fetch });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ApiProvider client={client}>
        <AuthProvider>
          <MemoryRouter initialEntries={[`/reset-password${search}`]}>
            <ResetPasswordPage />
          </MemoryRouter>
        </AuthProvider>
      </ApiProvider>
    </QueryClientProvider>,
  );
  return { calls, fetchMock };
}

async function submitNewPassword(password: string) {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('New password'), password);
  await user.type(screen.getByLabelText('Confirm new password'), password);
  await user.click(screen.getByRole('button', { name: /reset password/i }));
}

describe('ResetPasswordPage — the token handoff', () => {
  it('sends the token from the query string verbatim', async () => {
    const { calls } = renderResetPassword(`?token=${TOKEN}`);

    await submitNewPassword('a-new-password-1');

    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.url).toContain('/auth/reset-password');
    // `toBe`, not `toContain`: a token that arrives URL-encoded, truncated or
    // trimmed still "contains" most of itself and would hash to nothing.
    expect((calls[0]?.body as { token: string }).token).toBe(TOKEN);
    expect((calls[0]?.body as { password: string }).password).toBe('a-new-password-1');
  });

  it('confirms the password was updated once the API accepts', async () => {
    renderResetPassword(`?token=${TOKEN}`);
    await submitNewPassword('a-new-password-1');
    expect(await screen.findByText(/password updated/i)).toBeInTheDocument();
  });

  it('refuses to post when the link carries no token', () => {
    const { calls } = renderResetPassword('');

    // No form at all — there is nothing to redeem, so offering the fields would
    // collect a password and then fail at the API for reasons the user can't see.
    expect(screen.getByText(/invalid reset link/i)).toBeInTheDocument();
    expect(screen.queryByLabelText('New password')).toBeNull();
    expect(calls).toHaveLength(0);
  });
});

describe('ResetPasswordPage — a rejected token', () => {
  it('tells the user the link expired rather than blaming the password', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/auth/me')) return new Response(null, { status: 401 });
      return new Response(JSON.stringify({ error: 'Bad Request', message: 'INVALID_OR_EXPIRED' }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      });
    });
    const client = createApiClient({ baseUrl: 'http://test', fetch: fetchMock as typeof fetch });
    render(
      <QueryClientProvider client={createQueryClient()}>
        <ApiProvider client={client}>
          <AuthProvider>
            <MemoryRouter initialEntries={[`/reset-password?token=${TOKEN}`]}>
              <ResetPasswordPage />
            </MemoryRouter>
          </AuthProvider>
        </ApiProvider>
      </QueryClientProvider>,
    );

    await submitNewPassword('a-new-password-1');

    // The 400 branch specifically: an expired link is recoverable by requesting
    // another one, and the generic "something went wrong" copy does not say so.
    expect(await screen.findByRole('alert')).toHaveTextContent(/invalid or has expired/i);
  });
});
