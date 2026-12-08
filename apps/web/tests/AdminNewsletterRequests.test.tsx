import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { createApiClient } from '@nevarro/api-client';
import { ApiProvider, createQueryClient } from '@nevarro/hooks';
import { AdminNewsletterRequestsPage } from '../src/pages/AdminNewsletterRequests';

function makeItem(over: Partial<{ id: string; query: string; handled: boolean }> = {}) {
  return {
    id: over.id ?? 'req-1',
    query: over.query ?? 'The Generalist',
    note: 'Please add this one',
    handled: over.handled ?? false,
    createdAt: '2026-07-20T12:00:00.000Z',
    user: { id: 'u1', email: 'reader@example.com' },
  };
}

function renderPage(items: ReturnType<typeof makeItem>[]) {
  const patchCalls: string[] = [];
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = init?.method ?? 'GET';
    if (method === 'PATCH') {
      patchCalls.push(url);
      return new Response(null, { status: 204 });
    }
    if (url.endsWith('/admin/newsletter-requests')) {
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
        <MemoryRouter>
          <AdminNewsletterRequestsPage />
        </MemoryRouter>
      </ApiProvider>
    </QueryClientProvider>,
  );
  return { patchCalls };
}

describe('AdminNewsletterRequestsPage', () => {
  it('lists submitted requests', async () => {
    renderPage([makeItem({ query: 'The Generalist' })]);
    expect(await screen.findByText('The Generalist')).toBeInTheDocument();
    expect(screen.getByText('reader@example.com', { exact: false })).toBeInTheDocument();
  });

  it('marks a request handled', async () => {
    const user = userEvent.setup();
    const { patchCalls } = renderPage([makeItem({ id: 'req-9' })]);
    await user.click(await screen.findByTestId('admin-request-toggle-req-9'));
    await waitFor(() => {
      expect(patchCalls.some((u) => u.endsWith('/admin/newsletter-requests/req-9'))).toBe(true);
    });
  });

  it('shows an empty state when there are no requests', async () => {
    renderPage([]);
    expect(await screen.findByText(/no requests yet/i)).toBeInTheDocument();
  });
});
