import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type * as PixelArt from '../src/lib/avatar/pixel-art';

const { updateMutate, removeMutate } = vi.hoisted(() => ({
  updateMutate: vi.fn(),
  removeMutate: vi.fn(),
}));
vi.mock('@nevarro/hooks', () => ({
  useUpdateAvatar: () => ({ mutate: updateMutate, isPending: false }),
  useRemoveAvatar: () => ({ mutate: removeMutate, isPending: false }),
}));
// Canvas isn't implemented in jsdom; the engine itself is tested separately, so
// stub the PNG rasteriser to a known data URL here.
vi.mock('../src/lib/avatar/pixel-art', async (orig) => {
  const actual = await orig<typeof PixelArt>();
  return { ...actual, spriteToPngDataUrl: () => 'data:image/png;base64,ZZZZ' };
});

import { AvatarPickerDialog } from '../src/components/avatar/AvatarPickerDialog';

beforeEach(() => {
  updateMutate.mockClear();
  removeMutate.mockClear();
  localStorage.clear();
});

describe('AvatarPickerDialog', () => {
  it('renders nothing when closed', () => {
    const { container } = render(<AvatarPickerDialog open={false} onClose={() => {}} />);
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows category tabs and preset thumbnails when open', () => {
    render(<AvatarPickerDialog open onClose={() => {}} />);
    expect(screen.getByRole('dialog', { name: 'Choose your picture' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Places' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Eiffel Tower' })).toBeInTheDocument();
  });

  it('saves a PNG data URL and closes when a preset is picked', () => {
    const onClose = vi.fn();
    render(<AvatarPickerDialog open onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Eiffel Tower' }));
    expect(updateMutate).toHaveBeenCalledWith('data:image/png;base64,ZZZZ', expect.anything());
    // onClose fires from the mutation's onSuccess callback.
    updateMutate.mock.calls[0]![1]!.onSuccess?.();
    expect(onClose).toHaveBeenCalled();
  });

  it('switches the visible category', () => {
    render(<AvatarPickerDialog open onClose={() => {}} />);
    expect(screen.queryByRole('button', { name: 'Donut' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Food' }));
    expect(screen.getByRole('button', { name: 'Donut' })).toBeInTheDocument();
  });

  it('removes the avatar only when one is set', () => {
    const { rerender } = render(<AvatarPickerDialog open onClose={() => {}} />);
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
    rerender(<AvatarPickerDialog open onClose={() => {}} avatarUrl="data:image/png;base64,xx" />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(removeMutate).toHaveBeenCalled();
  });
});
