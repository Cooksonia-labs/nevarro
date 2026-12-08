import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ApiError } from '@nevarro/api-client';

const { pubState, authState, mockSubscribe } = vi.hoisted(() => ({
  pubState: { data: undefined as unknown, isLoading: false, error: null as unknown },
  authState: { user: null as unknown },
  mockSubscribe: vi.fn(),
}));

vi.mock('@nevarro/hooks', () => ({
  usePublicStack: () => pubState,
  useAuth: () => authState,
  useSubscribeToPublicStack: () => ({ mutate: mockSubscribe, isPending: false }),
}));
vi.mock('../src/lib/toast', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../src/components/public/ShareReaderBar', () => ({ ShareReaderBar: () => null }));

import { StackViewPage } from '../src/pages/StackView';

const stackData = {
  title: 'AI reads',
  description: 'the best AI newsletters',
  coverEmoji: '🤖',
  itemCount: 2,
  viewCount: 5,
  curator: { username: 'curator1', displayName: 'Curator One', avatarUrl: null },
  items: [
    {
      domain: 'stratechery.com',
      name: 'Stratechery',
      description: null,
      signupUrl: null,
      category: 'Tech',
      note: 'a favourite',
    },
    {
      domain: 'platformer.news',
      name: 'Platformer',
      description: null,
      signupUrl: null,
      category: null,
      note: null,
    },
  ],
};

function renderView() {
  render(
    <MemoryRouter initialEntries={['/stack/tok_abc']}>
      <Routes>
        <Route path="/stack/:token" element={<StackViewPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('StackViewPage', () => {
  beforeEach(() => {
    pubState.data = undefined;
    pubState.isLoading = false;
    pubState.error = null;
    authState.user = null;
    mockSubscribe.mockClear();
  });

  it('renders a branded not-found for a private/unknown token', () => {
    pubState.error = new ApiError(404, 'Not found', null);
    renderView();
    expect(screen.getByText(/isn’t available/i)).toBeInTheDocument();
  });

  it('shows the stack, its items, and a signup CTA for logged-out visitors', () => {
    pubState.data = stackData;
    renderView();
    expect(screen.getByText('AI reads')).toBeInTheDocument();
    expect(screen.getByText('Stratechery')).toBeInTheDocument();
    expect(screen.getByText('“a favourite”')).toBeInTheDocument();
    expect(screen.getByTestId('public-subscribe-all')).toHaveTextContent(
      'Get Nevarro to subscribe',
    );
  });

  it('subscribes in place when a signed-in visitor clicks the CTA', () => {
    pubState.data = stackData;
    authState.user = { id: 'u1' };
    renderView();
    const cta = screen.getByTestId('public-subscribe-all');
    expect(cta).toHaveTextContent('Subscribe to all');
    fireEvent.click(cta);
    expect(mockSubscribe).toHaveBeenCalled();
  });
});
