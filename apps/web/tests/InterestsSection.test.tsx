import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const { mutate, showToast } = vi.hoisted(() => ({ mutate: vi.fn(), showToast: vi.fn() }));

vi.mock('@nevarro/hooks', () => ({
  useUpdateInterests: () => ({ mutate, isPending: false }),
}));
vi.mock('../src/lib/toast', () => ({
  useToast: () => ({ showToast }),
}));

import { InterestsSection } from '../src/components/settings/InterestsSection';

function chip(name: string) {
  return screen.getByRole('button', { name: new RegExp(`^${name}$`) });
}

describe('InterestsSection', () => {
  beforeEach(() => {
    mutate.mockReset();
    showToast.mockReset();
  });

  it('marks the persisted interests as pressed and starts with Save disabled', () => {
    render(<InterestsSection interests={['tech', 'finance']} />);
    expect(chip('Tech')).toHaveAttribute('aria-pressed', 'true');
    expect(chip('Finance')).toHaveAttribute('aria-pressed', 'true');
    expect(chip('Sports')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('interests-save')).toBeDisabled();
    expect(screen.queryByText(/unsaved changes/i)).not.toBeInTheDocument();
  });

  it('enables Save once a chip changes and persists the new set', async () => {
    render(<InterestsSection interests={['tech']} />);
    await userEvent.click(chip('Science')); // add
    expect(screen.getByText(/unsaved changes/i)).toBeInTheDocument();
    const saveBtn = screen.getByTestId('interests-save');
    expect(saveBtn).toBeEnabled();

    await userEvent.click(saveBtn);
    expect(mutate).toHaveBeenCalledTimes(1);
    expect([...mutate.mock.calls[0][0]].sort()).toEqual(['science', 'tech']);

    // Fire the mutation's onSuccess to prove the confirmation toast is wired.
    mutate.mock.calls[0][1].onSuccess();
    expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'success' }));
  });

  it('re-disables Save when the selection returns to the persisted set', async () => {
    render(<InterestsSection interests={['tech']} />);
    await userEvent.click(chip('Tech')); // remove → dirty
    expect(screen.getByTestId('interests-save')).toBeEnabled();
    await userEvent.click(chip('Tech')); // re-add → back to original
    expect(screen.getByTestId('interests-save')).toBeDisabled();
  });

  it('normalises unknown/duplicate persisted slugs (grid ignores them)', () => {
    render(<InterestsSection interests={['TECH', 'not-a-topic', 'tech']} />);
    expect(chip('Tech')).toHaveAttribute('aria-pressed', 'true');
    // Save stays disabled: the working set equals the normalised persisted set.
    expect(screen.getByTestId('interests-save')).toBeDisabled();
  });
});
