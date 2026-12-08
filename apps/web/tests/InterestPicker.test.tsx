import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const { mutate, onDone } = vi.hoisted(() => ({ mutate: vi.fn(), onDone: vi.fn() }));

vi.mock('@nevarro/hooks', () => ({
  useUpdateInterests: () => ({ mutate, isPending: false }),
}));

import { InterestPicker } from '../src/components/onboarding/InterestPicker';

describe('InterestPicker', () => {
  beforeEach(() => {
    mutate.mockReset();
    onDone.mockReset();
  });

  it('disables continue until at least one topic is picked', async () => {
    render(<InterestPicker onDone={onDone} />);
    const cont = screen.getByRole('button', { name: /pick a few to continue/i });
    expect(cont).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: /Tech/i }));
    const contNow = screen.getByRole('button', { name: /continue with 1/i });
    expect(contNow).toBeEnabled();
  });

  it('persists the selected slugs and advances on continue', async () => {
    render(<InterestPicker onDone={onDone} />);
    await userEvent.click(screen.getByRole('button', { name: /^Tech$/i }));
    await userEvent.click(screen.getByRole('button', { name: /^Finance$/i }));
    await userEvent.click(screen.getByRole('button', { name: /continue with 2/i }));

    expect(mutate).toHaveBeenCalledTimes(1);
    expect([...mutate.mock.calls[0][0]].sort()).toEqual(['finance', 'tech']);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('toggles a topic off when tapped twice', async () => {
    render(<InterestPicker onDone={onDone} />);
    const tech = screen.getByRole('button', { name: /^Tech$/i });
    await userEvent.click(tech);
    expect(tech).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(tech);
    expect(tech).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: /pick a few to continue/i })).toBeDisabled();
  });

  it('skips with an empty list', async () => {
    render(<InterestPicker onDone={onDone} />);
    await userEvent.click(screen.getByRole('button', { name: /skip for now/i }));
    expect(mutate).toHaveBeenCalledWith([]);
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});
