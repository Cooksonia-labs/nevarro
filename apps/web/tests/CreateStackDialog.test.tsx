import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const { mockMutate, mockReset } = vi.hoisted(() => ({
  mockMutate: vi.fn(),
  mockReset: vi.fn(),
}));

vi.mock('@nevarro/hooks', () => ({
  useCreateStack: () => ({ mutate: mockMutate, isPending: false, reset: mockReset }),
}));

import { ToastProvider } from '../src/lib/toast';
import { CreateStackDialog } from '../src/components/stacks/CreateStackDialog';

function renderDialog(open = true) {
  const onClose = vi.fn();
  render(
    <ToastProvider>
      <CreateStackDialog open={open} onClose={onClose} />
    </ToastProvider>,
  );
  return { onClose };
}

describe('CreateStackDialog', () => {
  beforeEach(() => {
    mockMutate.mockClear();
    mockReset.mockClear();
  });

  it('renders nothing when closed', () => {
    renderDialog(false);
    expect(screen.queryByTestId('create-stack-dialog')).not.toBeInTheDocument();
  });

  it('disables Create until a title is entered', () => {
    renderDialog();
    expect(screen.getByTestId('create-stack-submit')).toBeDisabled();
    fireEvent.change(screen.getByTestId('create-stack-title-input'), {
      target: { value: 'My AI stack' },
    });
    expect(screen.getByTestId('create-stack-submit')).toBeEnabled();
  });

  it('creates with the trimmed title and emoji', () => {
    renderDialog();
    fireEvent.change(screen.getByLabelText('Cover emoji'), { target: { value: '🤖' } });
    fireEvent.change(screen.getByTestId('create-stack-title-input'), {
      target: { value: '  My AI stack  ' },
    });
    fireEvent.click(screen.getByTestId('create-stack-submit'));
    expect(mockMutate).toHaveBeenCalledWith(
      { title: 'My AI stack', coverEmoji: '🤖' },
      expect.anything(),
    );
  });

  it('does not create with a blank title', () => {
    renderDialog();
    fireEvent.change(screen.getByTestId('create-stack-title-input'), { target: { value: '   ' } });
    fireEvent.click(screen.getByTestId('create-stack-submit'));
    expect(mockMutate).not.toHaveBeenCalled();
  });
});
