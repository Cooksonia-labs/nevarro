import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { createApiClient } from '@nevarro/api-client';
import { ApiProvider, createQueryClient } from '@nevarro/hooks';
import { ToastProvider } from '../src/lib/toast';
import { ShareDialog } from '../src/components/ShareDialog';

function renderDialog(props: Partial<React.ComponentProps<typeof ShareDialog>> = {}) {
  const postUrls: string[] = [];
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if ((init?.method ?? 'GET') === 'POST') {
      postUrls.push(url);
      if (url.endsWith('/shares')) {
        return new Response(
          JSON.stringify({
            token: 'tok_abc',
            url: 'http://test/s/tok_abc',
            expiresAt: '2030-01-01T00:00:00.000Z',
            viewCount: 0,
            expiryDays: 30,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
    }
    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  });

  const client = createApiClient({ baseUrl: 'http://test', fetch: fetchMock as typeof fetch });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ApiProvider client={client}>
        <ToastProvider>
          <ShareDialog
            open
            onClose={() => {}}
            issueId="issue-1"
            issueSubject="Why edges keep winning"
            {...props}
          />
        </ToastProvider>
      </ApiProvider>
    </QueryClientProvider>,
  );
  return { postUrls };
}

describe('ShareDialog', () => {
  it('creates a public share link on demand and reveals it', async () => {
    const user = userEvent.setup();
    const { postUrls } = renderDialog();

    // Starts on the "create" step, not a pre-made link.
    expect(screen.getByRole('button', { name: /create share link/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /create share link/i }));

    await waitFor(() => {
      expect(postUrls.some((u) => u.endsWith('/shares'))).toBe(true);
    });
    // The public /s/:token preview URL is surfaced for copying.
    const linkInput = (await screen.findByLabelText('Link')) as HTMLInputElement;
    expect(linkInput.value).toContain('tok_abc');
    expect(screen.getByRole('button', { name: /copy/i })).toBeInTheDocument();
  });

  it('shows an existing share link immediately without creating a new one', async () => {
    const { postUrls } = renderDialog({
      existingShare: {
        token: 'tok_existing',
        url: 'http://test/s/tok_existing',
        viewCount: 3,
        expiresAt: '2030-01-01T00:00:00.000Z',
      },
    });

    const linkInput = (await screen.findByLabelText('Link')) as HTMLInputElement;
    expect(linkInput.value).toContain('tok_existing');
    expect(screen.getByText(/3 views/i)).toBeInTheDocument();
    expect(postUrls).toHaveLength(0);
  });
});
