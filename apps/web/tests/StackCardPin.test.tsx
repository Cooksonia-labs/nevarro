import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

const setPinned = vi.fn();
const state: { pinnedId: string | null } = { pinnedId: null };

vi.mock('@nevarro/hooks', () => ({
  usePinnedStack: () => ({
    data: { stack: state.pinnedId ? { id: state.pinnedId } : null },
    isLoading: false,
  }),
  useSetPinnedStack: () => ({ mutate: setPinned, isPending: false }),
}));

import { StackCard } from '../src/components/stacks/StackCard';

const STACK = {
  id: 's1',
  title: 'My AI stack',
  description: null,
  coverEmoji: '🤖',
  visibility: 'PRIVATE' as const,
  token: 'tok',
  itemCount: 3,
  updatedAt: '2026-08-30T00:00:00.000Z',
  previewDomains: ['stratechery.com', 'platformer.news'],
};

function renderCard() {
  render(
    <MemoryRouter>
      <StackCard stack={STACK} />
    </MemoryRouter>,
  );
}

describe('StackCard pin control', () => {
  beforeEach(() => {
    setPinned.mockClear();
    state.pinnedId = null;
  });

  it('pins an unpinned stack by id', async () => {
    renderCard();
    const button = screen.getByTestId('pin-stack-s1');
    expect(button).toHaveAttribute('aria-pressed', 'false');

    await userEvent.click(button);
    expect(setPinned).toHaveBeenCalledWith('s1');
  });

  // Pinning is single-slot, so clicking the already-pinned stack is the only
  // way to end up with nothing pinned.
  it('unpins the already-pinned stack by sending null', async () => {
    state.pinnedId = 's1';
    renderCard();
    const button = screen.getByTestId('pin-stack-s1');
    expect(button).toHaveAttribute('aria-pressed', 'true');

    await userEvent.click(button);
    expect(setPinned).toHaveBeenCalledWith(null);
  });

  // The button is a sibling of the card's <a>, not a child — a <button> inside
  // an <a> is invalid HTML and browsers disagree on what the click does.
  it('does not navigate when the pin button is clicked', async () => {
    renderCard();
    await userEvent.click(screen.getByTestId('pin-stack-s1'));

    const link = screen.getByTestId('stack-card-s1');
    expect(link.contains(screen.getByTestId('pin-stack-s1'))).toBe(false);
  });

  it('still links the card body to the stack', () => {
    renderCard();
    expect(screen.getByTestId('stack-card-s1')).toHaveAttribute('href', '/stacks/s1');
  });
});
