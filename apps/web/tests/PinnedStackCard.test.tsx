import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';

const setPinned = vi.fn();
const state: { stack: unknown | null } = { stack: null };

vi.mock('@nevarro/hooks', () => ({
  usePinnedStack: () => ({ data: { stack: state.stack }, isLoading: false }),
  useSetPinnedStack: () => ({ mutate: setPinned, isPending: false }),
}));

import { PinnedStackCard } from '../src/components/home/PinnedStackCard';

/** Surfaces the current path so "clicking Unpin did not navigate" is asserted
 *  rather than assumed. */
function Location() {
  return <div data-testid="location">{useLocation().pathname}</div>;
}

function renderCard() {
  render(
    <MemoryRouter>
      <PinnedStackCard />
      <Location />
    </MemoryRouter>,
  );
}

describe('PinnedStackCard', () => {
  beforeEach(() => {
    setPinned.mockClear();
    state.stack = null;
  });

  // Home's first screen belongs to reading. An unpinned reader should see
  // exactly what they saw before the feature existed — no empty slot, no prompt.
  it('renders nothing when no stack is pinned', () => {
    const { container } = render(
      <MemoryRouter>
        <PinnedStackCard />
      </MemoryRouter>,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('opens the stack from anywhere on the strip, not just the title', () => {
    // The title alone used to be the anchor, so clicking the emoji, the count,
    // the preview logos or any gap between them did nothing — most of a row
    // that plainly looks clickable.
    state.stack = {
      id: 's1',
      title: 'Monday reading',
      coverEmoji: '📚',
      itemCount: 4,
      previewDomains: ['stratechery.com'],
    };
    renderCard();

    expect(screen.getByTestId('pinned-stack')).toBeInTheDocument();
    const link = screen.getByTestId('pinned-stack-open');
    expect(link).toHaveAttribute('href', '/stacks/s1');
    expect(screen.getByText('4 newsletters')).toBeInTheDocument();

    // Everything visible on the strip is *inside* the link, so a click
    // anywhere on it navigates.
    expect(link).toContainElement(screen.getByText('Monday reading'));
    expect(link).toContainElement(screen.getByText('4 newsletters'));
    expect(link).toContainElement(screen.getByText('📚'));
  });

  it('names the link for what it does, not by reciting the strip', () => {
    // An <a> takes its accessible name from its contents, so wrapping the whole
    // row would otherwise announce "Pinned Monday reading 4 newsletters".
    state.stack = {
      id: 's1',
      title: 'Monday reading',
      coverEmoji: '📚',
      itemCount: 4,
      previewDomains: [],
    };
    renderCard();

    expect(screen.getByRole('link', { name: 'Open Monday reading' })).toBeInTheDocument();
  });

  it('keeps Unpin outside the link, so unpinning never navigates', async () => {
    // A <button> inside an <a> is invalid HTML and browsers disagree about
    // which one the click reaches.
    state.stack = {
      id: 's1',
      title: 'Monday reading',
      coverEmoji: '📚',
      itemCount: 4,
      previewDomains: [],
    };
    renderCard();

    const unpin = screen.getByTestId('unpin-stack');
    expect(screen.getByTestId('pinned-stack-open')).not.toContainElement(unpin);

    await userEvent.click(unpin);
    expect(setPinned).toHaveBeenCalledWith(null);
    expect(screen.getByTestId('location')).toHaveTextContent('/');
  });

  it('singularizes a one-newsletter stack', () => {
    state.stack = {
      id: 's2',
      title: 'Just one',
      coverEmoji: null,
      itemCount: 1,
      previewDomains: [],
    };
    renderCard();

    expect(screen.getByText('1 newsletter')).toBeInTheDocument();
  });

  it('unpins by sending null', async () => {
    state.stack = {
      id: 's1',
      title: 'Monday reading',
      coverEmoji: '📚',
      itemCount: 4,
      previewDomains: [],
    };
    renderCard();

    await userEvent.click(screen.getByTestId('unpin-stack'));
    expect(setPinned).toHaveBeenCalledWith(null);
  });
});
