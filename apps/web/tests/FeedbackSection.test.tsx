import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const { mockMutate } = vi.hoisted(() => ({
  mockMutate: vi.fn(),
}));

vi.mock('@nevarro/hooks', () => ({
  useSubmitFeedback: () => ({ mutate: mockMutate, isPending: false }),
}));

import { FEEDBACK_MESSAGE_MAX } from '@nevarro/api-client';
import { ToastProvider } from '../src/lib/toast';
import { FeedbackSection } from '../src/components/settings/FeedbackSection';

function renderSection() {
  render(
    <ToastProvider>
      <FeedbackSection />
    </ToastProvider>,
  );
}

describe('FeedbackSection', () => {
  beforeEach(() => {
    mockMutate.mockClear();
  });

  it('disables Send until there is a non-blank message', () => {
    renderSection();
    expect(screen.getByTestId('feedback-send')).toBeDisabled();

    fireEvent.change(screen.getByTestId('feedback-message'), { target: { value: '   ' } });
    expect(screen.getByTestId('feedback-send')).toBeDisabled();

    fireEvent.change(screen.getByTestId('feedback-message'), { target: { value: 'a real idea' } });
    expect(screen.getByTestId('feedback-send')).toBeEnabled();
  });

  it('submits the chosen category with a trimmed message', () => {
    renderSection();
    fireEvent.click(screen.getByRole('radio', { name: 'Bug' }));
    fireEvent.change(screen.getByTestId('feedback-message'), {
      target: { value: '  dark mode flashes  ' },
    });
    fireEvent.click(screen.getByTestId('feedback-send'));

    expect(mockMutate).toHaveBeenCalledTimes(1);
    expect(mockMutate.mock.calls[0]![0]).toEqual({
      category: 'BUG',
      message: 'dark mode flashes',
    });
  });

  // The limit is enforced by refusing to send, never by editing what the user
  // typed. These three assertions together fail against a `.slice(0, MAX_LEN)`
  // change handler, which is what shipped before.
  it('keeps over-length text instead of truncating it, and refuses to send', () => {
    renderSection();
    const tooLong = 'a'.repeat(FEEDBACK_MESSAGE_MAX + 25);
    const textarea = screen.getByTestId('feedback-message') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: tooLong } });

    // Nothing was silently clipped.
    expect(textarea.value).toHaveLength(FEEDBACK_MESSAGE_MAX + 25);
    // The user is told, by how much.
    expect(screen.getByTestId('feedback-too-long')).toHaveTextContent('25 characters over');
    // And the send is blocked rather than posting a body that would 400.
    expect(screen.getByTestId('feedback-send')).toBeDisabled();

    fireEvent.click(screen.getByTestId('feedback-send'));
    expect(mockMutate).not.toHaveBeenCalled();
  });

  it('allows exactly the maximum, and clears the warning when trimmed back', () => {
    renderSection();
    const textarea = screen.getByTestId('feedback-message');

    fireEvent.change(textarea, { target: { value: 'a'.repeat(FEEDBACK_MESSAGE_MAX + 1) } });
    expect(screen.getByTestId('feedback-send')).toBeDisabled();

    fireEvent.change(textarea, { target: { value: 'a'.repeat(FEEDBACK_MESSAGE_MAX) } });
    expect(screen.queryByTestId('feedback-too-long')).not.toBeInTheDocument();
    expect(screen.getByTestId('feedback-send')).toBeEnabled();
  });

  // The submitter-facing tracker was removed on purpose: a visible
  // Planned/Shipped status is a roadmap promise the product doesn't make.
  it('shows no submission history or status tracker', () => {
    renderSection();
    expect(screen.queryByTestId('feedback-history')).not.toBeInTheDocument();
    expect(screen.queryByTestId('feedback-empty')).not.toBeInTheDocument();
    // Scoped to the heading: the textarea keeps an sr-only label of the same name.
    expect(screen.queryByRole('heading', { name: 'Your feedback' })).not.toBeInTheDocument();
  });
});
