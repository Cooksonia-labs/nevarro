import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const { mockSave, mockUnsave } = vi.hoisted(() => ({ mockSave: vi.fn(), mockUnsave: vi.fn() }));

vi.mock('@nevarro/hooks', () => ({
  useSaveStack: () => ({ mutate: mockSave, isPending: false }),
  useUnsaveStack: () => ({ mutate: mockUnsave, isPending: false }),
}));
vi.mock('../src/lib/toast', () => ({ useToast: () => ({ showToast: vi.fn() }) }));

import { CommunityStackCard } from '../src/components/stacks/CommunityStackCard';

const stack = {
  id: 'cs1',
  token: 'tok_cs1',
  title: 'Best investing newsletters',
  description: null,
  coverEmoji: '💸',
  itemCount: 3,
  saveCount: 4,
  viewCount: 10,
  previewDomains: ['a.com', 'b.com'],
  curator: { username: 'moneyguy', displayName: null, avatarUrl: null },
  saved: false,
};

function renderCard(overrides: Partial<typeof stack> = {}) {
  render(
    <MemoryRouter>
      <CommunityStackCard stack={{ ...stack, ...overrides }} />
    </MemoryRouter>,
  );
}

describe('CommunityStackCard', () => {
  beforeEach(() => {
    mockSave.mockClear();
    mockUnsave.mockClear();
  });

  it('links to the public stack and attributes the curator', () => {
    renderCard();
    const card = screen.getByTestId('community-stack-cs1');
    expect(card).toHaveAttribute('href', '/stack/tok_cs1');
    expect(screen.getByText(/@moneyguy/)).toBeInTheDocument();
  });

  it('saves an unsaved stack and bumps the count optimistically', () => {
    renderCard({ saved: false, saveCount: 4 });
    const btn = screen.getByTestId('community-save-cs1');
    expect(btn).toHaveTextContent('4');
    fireEvent.click(btn);
    expect(mockSave).toHaveBeenCalledWith('cs1', expect.anything());
    expect(btn).toHaveTextContent('5');
    expect(btn).toHaveAttribute('aria-pressed', 'true');
  });

  it('unsaves a saved stack', () => {
    renderCard({ saved: true, saveCount: 4 });
    const btn = screen.getByTestId('community-save-cs1');
    fireEvent.click(btn);
    expect(mockUnsave).toHaveBeenCalledWith('cs1', expect.anything());
    expect(btn).toHaveTextContent('3');
  });
});
