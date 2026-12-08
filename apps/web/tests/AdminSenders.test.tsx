import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { createApiClient } from '@nevarro/api-client';
import { ApiProvider, createQueryClient } from '@nevarro/hooks';
import { ToastProvider } from '../src/lib/toast';
import { AdminSendersPage } from '../src/pages/AdminSenders';

function masterSender(over: Partial<{ senderId: string; fromName: string }> = {}) {
  return {
    senderId: over.senderId ?? 'snd-1',
    fromEmail: 'hello@daily.com',
    fromName: over.fromName ?? 'The Daily',
    sentinelFirstName: 'Nev',
    sentinelLastName: 'Arro',
    status: 'ACTIVE',
    subscribedAt: '2026-07-20T12:00:00.000Z',
  };
}

function renderPage(items: ReturnType<typeof masterSender>[]) {
  const postBodies: string[] = [];
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = init?.method ?? 'GET';
    if (method === 'POST' && url.endsWith('/admin/senders')) {
      postBodies.push(String(init?.body ?? ''));
      return new Response(JSON.stringify({ senderId: 'new', masterSubscriptionId: 'ms1' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.endsWith('/admin/senders')) {
      return new Response(JSON.stringify({ items }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  });

  const client = createApiClient({ baseUrl: 'http://test', fetch: fetchMock as typeof fetch });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ApiProvider client={client}>
        <ToastProvider>
          <MemoryRouter>
            <AdminSendersPage />
          </MemoryRouter>
        </ToastProvider>
      </ApiProvider>
    </QueryClientProvider>,
  );
  return { postBodies };
}

describe('AdminSendersPage', () => {
  it('lists carried master senders', async () => {
    renderPage([masterSender({ fromName: 'The Daily' })]);
    expect(await screen.findByText('The Daily')).toBeInTheDocument();
    expect(screen.getByText('hello@daily.com')).toBeInTheDocument();
  });

  it('registers a new sender from the form', async () => {
    const user = userEvent.setup();
    const { postBodies } = renderPage([]);
    await user.type(screen.getByPlaceholderText('hello@newsletter.com'), 'new@paper.com');
    await user.type(screen.getByPlaceholderText('The Newsletter'), 'The Paper');
    await user.click(screen.getByRole('button', { name: /register sender/i }));
    await waitFor(() => {
      expect(postBodies.some((b) => b.includes('new@paper.com') && b.includes('The Paper'))).toBe(
        true,
      );
    });
  });

  it('shows an empty state when no senders are registered', async () => {
    renderPage([]);
    expect(await screen.findByText(/no master senders yet/i)).toBeInTheDocument();
  });
});
