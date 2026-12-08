import { describe, expect, it, vi } from 'vitest';
import { render, renderHook, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { ApiClient, AuthUser } from '@nevarro/api-client';
import { ApiProvider, AuthProvider, createQueryClient, useAuth } from '@nevarro/hooks';
import { DisconnectExtensionButton } from '../src/components/settings/DisconnectExtensionButton';
import { ToastProvider } from '../src/lib/toast';

/**
 * F-30b, client side. The Danger Zone row used to be labelled "Sign out
 * everywhere" while clearing only this browser's cookie, and the 90-day
 * extension token had no off switch at all.
 */

function renderDisconnect(client: ApiClient) {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <ApiProvider client={client}>
        <ToastProvider>
          <DisconnectExtensionButton />
        </ToastProvider>
      </ApiProvider>
    </QueryClientProvider>,
  );
}

describe('DisconnectExtensionButton', () => {
  it('needs a second click, then revokes extension tokens', async () => {
    const revokeExtensionTokens = vi.fn(async () => undefined);
    renderDisconnect({ revokeExtensionTokens } as unknown as ApiClient);

    await userEvent.click(screen.getByTestId('disconnect-extension'));
    expect(revokeExtensionTokens).not.toHaveBeenCalled();

    await userEvent.click(screen.getByTestId('disconnect-extension'));
    await waitFor(() => expect(revokeExtensionTokens).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Browser extension disconnected.')).toBeInTheDocument();
  });

  it('says so when the revoke fails, rather than claiming success', async () => {
    const revokeExtensionTokens = vi.fn(async () => {
      throw new Error('500');
    });
    renderDisconnect({ revokeExtensionTokens } as unknown as ApiClient);

    await userEvent.click(screen.getByTestId('disconnect-extension'));
    await userEvent.click(screen.getByTestId('disconnect-extension'));
    expect(await screen.findByText(/Couldn’t disconnect the extension/)).toBeInTheDocument();
    expect(screen.queryByText('Browser extension disconnected.')).not.toBeInTheDocument();
  });
});

describe('useAuth().logoutEverywhere', () => {
  const user = { id: 'u1', email: 'reader@example.com' } as AuthUser;

  function setup() {
    const client = {
      getMe: vi.fn(async () => user),
      logout: vi.fn(async () => undefined),
      logoutEverywhere: vi.fn(async () => undefined),
    } as unknown as ApiClient;
    const queryClient = createQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <ApiProvider client={client}>
          <AuthProvider>{children}</AuthProvider>
        </ApiProvider>
      </QueryClientProvider>
    );
    return { client, queryClient, ...renderHook(() => useAuth(), { wrapper }) };
  }

  it('calls the revoking endpoint, not the cookie-only one, and drops the cache', async () => {
    const { client, queryClient, result } = setup();
    await waitFor(() => expect(result.current.user).not.toBeNull());
    queryClient.setQueryData(['issues'], ['someone else’s inbox']);

    await act(() => result.current.logoutEverywhere());

    expect(client.logoutEverywhere).toHaveBeenCalledTimes(1);
    expect(client.logout).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(['issues'])).toBeUndefined();
    await waitFor(() => expect(result.current.user).toBeNull());
  });

  it('plain logout still only clears this device', async () => {
    const { client, result } = setup();
    await waitFor(() => expect(result.current.user).not.toBeNull());
    await act(() => result.current.logout());
    expect(client.logout).toHaveBeenCalledTimes(1);
    expect(client.logoutEverywhere).not.toHaveBeenCalled();
  });
});
