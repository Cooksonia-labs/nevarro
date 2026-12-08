import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const { mockUpdate } = vi.hoisted(() => ({ mockUpdate: vi.fn() }));

vi.mock('@nevarro/hooks', () => ({
  useUpdateStack: () => ({ mutate: mockUpdate, isPending: false }),
}));

import { ToastProvider } from '../src/lib/toast';
import { ShareStackDialog } from '../src/components/stacks/ShareStackDialog';

const baseStack = {
  id: 'st1',
  title: 'AI reads',
  description: null,
  coverEmoji: null,
  token: 'tok_abc',
  itemCount: 2,
  updatedAt: '2026-07-23T00:00:00.000Z',
  items: [],
};

function renderDialog(visibility: 'PRIVATE' | 'UNLISTED' | 'PUBLIC') {
  render(
    <ToastProvider>
      <ShareStackDialog open onClose={vi.fn()} stack={{ ...baseStack, visibility }} />
    </ToastProvider>,
  );
}

describe('ShareStackDialog', () => {
  beforeEach(() => mockUpdate.mockClear());

  it('shows no link while private and explains how to enable it', () => {
    renderDialog('PRIVATE');
    expect(screen.getByTestId('share-stack-toggle')).not.toBeChecked();
    expect(screen.queryByTestId('share-stack-url')).not.toBeInTheDocument();
  });

  it('enables sharing when toggled on', () => {
    renderDialog('PRIVATE');
    fireEvent.click(screen.getByTestId('share-stack-toggle'));
    expect(mockUpdate).toHaveBeenCalledWith({ visibility: 'UNLISTED' }, expect.anything());
  });

  it('exposes the public link once shared', () => {
    renderDialog('UNLISTED');
    const url = screen.getByTestId('share-stack-url') as HTMLInputElement;
    expect(url.value).toContain('/stack/tok_abc');
    // Toggling off returns it to private.
    fireEvent.click(screen.getByTestId('share-stack-toggle'));
    expect(mockUpdate).toHaveBeenCalledWith({ visibility: 'PRIVATE' }, expect.anything());
  });
});
