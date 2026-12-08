import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import type { ApiClient, OwnedShare } from '@nevarro/api-client';
import { ApiProvider, createQueryClient } from '@nevarro/hooks';
import { SharedLinksSection } from '../src/components/settings/SharedLinksSection';
import { ToastProvider } from '../src/lib/toast';

/**
 * F-7. Revoking a link also retracts the in-app copies it delivered, and the
 * confirmation says so — otherwise the sharer has no way to know the friend's
 * inbox copy is gone too.
 */
const share: OwnedShare = {
  id: 's1',
  token: 'tok',
  url: 'https://nevarroapp.com/s/tok',
  issueId: 'i1',
  subject: 'The Aggregation Edition',
  senderName: 'Stratechery',
  status: 'active',
  viewCount: 3,
  createdAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  revokedAt: null,
};

function renderWith(retractedCopies: number) {
  const client = {
    listShares: vi.fn(async () => ({ shares: [share] })),
    revokeShare: vi.fn(async () => ({ revokedAt: new Date().toISOString(), retractedCopies })),
  } as unknown as ApiClient;
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ApiProvider client={client}>
        <ToastProvider>
          <SharedLinksSection />
        </ToastProvider>
      </ApiProvider>
    </QueryClientProvider>,
  );
  return client;
}

async function revoke() {
  await userEvent.click(await screen.findByTestId('shared-link-revoke'));
  await userEvent.click(screen.getByTestId('shared-link-revoke-confirm'));
}

describe('SharedLinksSection revoke', () => {
  it('says how many inbox copies were taken back', async () => {
    const client = renderWith(2);
    await revoke();
    expect(client.revokeShare).toHaveBeenCalledWith('tok');
    expect(await screen.findByText(/removed from 2 inboxes/)).toBeInTheDocument();
  });

  it('reads naturally for a single copy', async () => {
    renderWith(1);
    await revoke();
    expect(await screen.findByText(/removed from the inbox you sent it to/)).toBeInTheDocument();
  });

  it('keeps the plain message when there were no in-app copies', async () => {
    renderWith(0);
    await revoke();
    expect(await screen.findByText(/no longer available/)).toBeInTheDocument();
  });
});
