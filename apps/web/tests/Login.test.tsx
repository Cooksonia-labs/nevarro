import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { createApiClient } from '@nevarro/api-client';
import { ApiProvider, AuthProvider, createQueryClient } from '@nevarro/hooks';
import { LoginPage } from '../src/pages/Login';

function renderLogin() {
  const queryClient = createQueryClient();
  const fetchMock = vi.fn(async (url: string) => {
    if (url.endsWith('/auth/me')) {
      return new Response(null, { status: 401 });
    }
    return new Response('{}', { status: 200 });
  });
  const client = createApiClient({ baseUrl: 'http://test', fetch: fetchMock as typeof fetch });
  return render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider client={client}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/login']}>
            <LoginPage />
          </MemoryRouter>
        </AuthProvider>
      </ApiProvider>
    </QueryClientProvider>,
  );
}

describe('LoginPage validation', () => {
  // Sign in with Apple was removed from the UI on 2026-08-16 (Google only).
  // Asserted rather than assumed: the button is one line in a shared component
  // used by both /login and /signup, so it is easy to reintroduce by accident.
  it('offers Google sign-in and no Apple button', () => {
    renderLogin();
    expect(screen.getByRole('link', { name: /sign in with google/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /apple/i })).toBeNull();
  });

  it('rejects an invalid email', async () => {
    const user = userEvent.setup();
    renderLogin();

    await user.type(screen.getByLabelText(/email/i), 'not-an-email');
    await user.type(screen.getByLabelText('Password'), 'doesntmatter');
    await user.click(screen.getByRole('button', { name: /log in/i }));

    expect(await screen.findByText(/enter a valid email/i)).toBeInTheDocument();
  });

  it('rejects an empty password', async () => {
    const user = userEvent.setup();
    renderLogin();

    await user.type(screen.getByLabelText(/email/i), 'user@example.com');
    await user.click(screen.getByRole('button', { name: /log in/i }));

    expect(await screen.findByText(/password is required/i)).toBeInTheDocument();
  });
});
