import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const { mockMutate, state } = vi.hoisted(() => ({
  mockMutate: vi.fn(),
  state: { data: null as null | Record<string, unknown> },
}));

vi.mock('@nevarro/hooks', () => ({
  useTopPick: () => ({ data: state.data }),
  useTopPickFeedback: () => ({ mutate: mockMutate }),
}));

import { TopPickCard } from '../src/components/inbox/TopPickCard';

const PICK = {
  issueId: 'i1',
  subject: 'Deep dive on chips',
  reason: 'Because you keep reading Stratechery',
  score: 1,
  sender: { id: 's1', fromName: 'Stratechery' },
};

describe('TopPickCard', () => {
  beforeEach(() => {
    state.data = null;
    mockMutate.mockClear();
  });

  it('renders nothing when there is no pick', () => {
    const { container } = render(<TopPickCard onOpen={() => {}} />);
    expect(container.firstChild).toBeNull();
  });

  it('shows the pick and opens it', () => {
    state.data = PICK;
    const onOpen = vi.fn();
    render(<TopPickCard onOpen={onOpen} />);

    expect(screen.getByTestId('top-pick-card')).toBeInTheDocument();
    expect(screen.getByText('Deep dive on chips')).toBeInTheDocument();
    expect(screen.getByText(/Stratechery/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Read' }));
    expect(onOpen).toHaveBeenCalledWith('i1');
  });

  it('sends up / down / dismiss feedback', () => {
    state.data = PICK;
    render(<TopPickCard onOpen={() => {}} />);

    fireEvent.click(screen.getByRole('button', { name: /More like this/i }));
    expect(mockMutate).toHaveBeenCalledWith({ issueId: 'i1', verdict: 'up' });

    fireEvent.click(screen.getByRole('button', { name: /Not for me/i }));
    expect(mockMutate).toHaveBeenCalledWith({ issueId: 'i1', verdict: 'down' });

    fireEvent.click(screen.getByRole('button', { name: /Dismiss this pick/i }));
    expect(mockMutate).toHaveBeenCalledWith({ issueId: 'i1', verdict: 'dismiss' });
  });
});
