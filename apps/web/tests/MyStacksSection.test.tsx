import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@nevarro/hooks', () => ({
  useStacks: () => ({
    data: {
      stacks: [
        {
          id: 's1',
          title: 'My AI stack',
          coverEmoji: '🤖',
          itemCount: 3,
          previewDomains: ['stratechery.com', 'platformer.news'],
        },
      ],
    },
    isLoading: false,
  }),
  useCreateStack: () => ({ mutate: vi.fn(), isPending: false, reset: vi.fn() }),
  // Every card carries a pin control; the pin itself is covered by
  // `StackCardPin.test.tsx`, so here it just needs to render.
  usePinnedStack: () => ({ data: { stack: null }, isLoading: false }),
  useSetPinnedStack: () => ({ mutate: vi.fn(), isPending: false }),
}));

import { ToastProvider } from '../src/lib/toast';
import { MyStacksSection } from '../src/components/stacks/MyStacksSection';

function renderSection() {
  render(
    <ToastProvider>
      <MemoryRouter>
        <MyStacksSection />
      </MemoryRouter>
    </ToastProvider>,
  );
}

describe('MyStacksSection', () => {
  it('renders the user’s stacks and a New stack tile', () => {
    renderSection();
    expect(screen.getByText('My stacks')).toBeInTheDocument();
    expect(screen.getByTestId('new-stack-tile')).toBeInTheDocument();
    const card = screen.getByTestId('stack-card-s1');
    expect(card).toBeInTheDocument();
    expect(card).toHaveAttribute('href', '/stacks/s1');
    expect(screen.getByText('My AI stack')).toBeInTheDocument();
    expect(screen.getByText('3 newsletters')).toBeInTheDocument();
    // "+1" more indicator (3 items, 2 preview domains).
    expect(screen.getByText('+1')).toBeInTheDocument();
  });
});
