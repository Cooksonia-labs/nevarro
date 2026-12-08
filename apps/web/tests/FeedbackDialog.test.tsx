import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const { mockMutate, mockReset } = vi.hoisted(() => ({
  mockMutate: vi.fn(),
  mockReset: vi.fn(),
}));

vi.mock('@nevarro/hooks', () => ({
  useSubmitFeedback: () => ({ mutate: mockMutate, isPending: false, reset: mockReset }),
}));

import { ToastProvider } from '../src/lib/toast';
import { FeedbackDialog } from '../src/components/FeedbackDialog';

function renderDialog(open = true) {
  const onClose = vi.fn();
  render(
    <ToastProvider>
      <FeedbackDialog open={open} onClose={onClose} />
    </ToastProvider>,
  );
  return { onClose };
}

describe('FeedbackDialog', () => {
  beforeEach(() => {
    mockMutate.mockClear();
    mockReset.mockClear();
  });

  it('renders nothing when closed', () => {
    renderDialog(false);
    expect(screen.queryByTestId('feedback-dialog')).not.toBeInTheDocument();
  });

  it('opens with the Idea category selected and Send disabled', () => {
    renderDialog();
    expect(screen.getByTestId('feedback-dialog')).toBeInTheDocument();
    expect(screen.getByTestId('feedback-category-IDEA')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('feedback-submit')).toBeDisabled();
  });

  it('submits the chosen category and message', () => {
    renderDialog();

    fireEvent.click(screen.getByTestId('feedback-category-BUG'));
    expect(screen.getByTestId('feedback-category-BUG')).toHaveAttribute('aria-checked', 'true');

    fireEvent.change(screen.getByTestId('feedback-message'), {
      target: { value: '  the reader scroll jumps  ' },
    });

    const send = screen.getByTestId('feedback-submit');
    expect(send).toBeEnabled();
    fireEvent.click(send);

    expect(mockMutate).toHaveBeenCalledWith(
      { category: 'BUG', message: 'the reader scroll jumps' },
      expect.anything(),
    );
  });

  it('does not submit a blank message', () => {
    renderDialog();
    fireEvent.change(screen.getByTestId('feedback-message'), { target: { value: '   ' } });
    expect(screen.getByTestId('feedback-submit')).toBeDisabled();
    fireEvent.click(screen.getByTestId('feedback-submit'));
    expect(mockMutate).not.toHaveBeenCalled();
  });
});
