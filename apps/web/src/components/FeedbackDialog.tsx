import { useEffect, useRef, useState } from 'react';
import { useSubmitFeedback } from '@nevarro/hooks';
import { ApiError, FEEDBACK_MESSAGE_MAX } from '@nevarro/api-client';
import type { FeedbackCategory } from '@nevarro/api-client';
import { useToast } from '../lib/toast';

export interface FeedbackDialogProps {
  open: boolean;
  onClose: () => void;
}

const CATEGORIES: { value: FeedbackCategory; label: string }[] = [
  { value: 'IDEA', label: 'Idea' },
  { value: 'BUG', label: 'Bug' },
  { value: 'OTHER', label: 'Other' },
];

const MAX_LEN = FEEDBACK_MESSAGE_MAX;

/**
 * The in-app product-feedback dialog: a small category picker (Idea / Bug /
 * Other) plus a short message, sent to the developers. Reached from the quiet
 * "Feedback" button in the inbox toolbar.
 */
export function FeedbackDialog({ open, onClose }: FeedbackDialogProps) {
  const submit = useSubmitFeedback();
  const { showToast } = useToast();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [category, setCategory] = useState<FeedbackCategory>('IDEA');
  const [message, setMessage] = useState('');

  // Reset to a clean form each time it opens, and focus the message field.
  useEffect(() => {
    if (open) {
      setCategory('IDEA');
      setMessage('');
      submit.reset();
      // Focus after the dialog paints.
      const id = requestAnimationFrame(() => textareaRef.current?.focus());
      return () => cancelAnimationFrame(id);
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const trimmed = message.trim();
  const over = trimmed.length - MAX_LEN;
  const isOver = over > 0;
  const canSend = trimmed.length > 0 && !isOver && !submit.isPending;

  function handleSend() {
    if (!canSend) return;
    submit.mutate(
      { category, message: trimmed },
      {
        onSuccess: () => {
          showToast({ variant: 'success', message: 'Thanks — your feedback went to the team.' });
          onClose();
        },
        onError: (err) => {
          // A length rejection is not retryable — the same body fails again.
          // Offer Retry only for failures that could plausibly succeed.
          const tooLong = err instanceof ApiError && err.status === 400;
          showToast({
            variant: 'error',
            message: tooLong
              ? `That's too long to send — please trim it to ${MAX_LEN} characters or fewer.`
              : "Couldn't send your feedback.",
            ...(tooLong ? {} : { action: { label: 'Retry', onClick: handleSend } }),
          });
        },
      },
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="feedback-dialog-title"
      data-testid="feedback-dialog"
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="material-strong w-full max-w-lg rounded-2xl border border-[color:var(--material-border)] p-6 shadow-xl"
      >
        <div className="flex items-start justify-between">
          <div>
            <h2 id="feedback-dialog-title" className="text-base font-semibold">
              Send feedback
            </h2>
            <p className="mt-1 text-sm text-[color:var(--text-muted)]">
              An idea, a bug, or anything else — it goes straight to the team.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded px-2 py-1 text-sm text-[color:var(--text-muted)] hover:bg-[color:var(--n-100)]"
          >
            ×
          </button>
        </div>

        <div
          role="radiogroup"
          aria-label="Feedback type"
          className="mt-4 flex items-center gap-0.5 rounded-xl bg-[color:var(--n-150)] p-1"
        >
          {CATEGORIES.map((c) => {
            const active = category === c.value;
            return (
              <button
                key={c.value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setCategory(c.value)}
                data-testid={`feedback-category-${c.value}`}
                className={
                  'flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ' +
                  (active
                    ? 'bg-[color:var(--n-50)] text-[color:var(--n-900)] shadow-sm dark:bg-[color:var(--n-300)]'
                    : 'text-[color:var(--text-muted)] hover:text-[color:var(--n-900)]')
                }
              >
                {c.label}
              </button>
            );
          })}
        </div>

        {/* No `maxLength`/slice — see FeedbackSection: silently clipping a long
            paste sends a truncated thought the user believes went whole. */}
        <textarea
          ref={textareaRef}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          rows={5}
          placeholder="What's on your mind?"
          aria-label="Your feedback"
          aria-invalid={isOver}
          aria-describedby="feedback-dialog-count"
          data-testid="feedback-message"
          className={[
            'mt-3 w-full resize-y rounded-md border bg-[color:var(--n-50)] px-3 py-2 text-sm text-[color:var(--n-900)] placeholder:text-[color:var(--text-muted)] focus:outline-none',
            isOver
              ? 'border-[color:var(--danger)]'
              : 'border-[color:var(--n-300)] focus:border-[color:var(--accent)]',
          ].join(' ')}
        />

        {isOver ? (
          <p
            role="alert"
            data-testid="feedback-too-long"
            className="mt-2 text-xs text-[color:var(--danger)]"
          >
            {over.toLocaleString()} character{over === 1 ? '' : 's'} over the limit — trim it to{' '}
            {MAX_LEN.toLocaleString()} to send.
          </p>
        ) : null}

        <div className="mt-4 flex items-center justify-between">
          <span
            id="feedback-dialog-count"
            data-testid="feedback-count"
            aria-live="polite"
            className={[
              'text-xs',
              isOver
                ? 'font-semibold text-[color:var(--danger)]'
                : 'text-[color:var(--text-muted)]',
            ].join(' ')}
          >
            {trimmed.length.toLocaleString()}/{MAX_LEN.toLocaleString()}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-[color:var(--n-300)] px-3 py-1.5 text-sm font-medium text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSend}
              disabled={!canSend}
              data-testid="feedback-submit"
              className="rounded-md bg-[color:var(--accent)] px-4 py-1.5 text-sm font-semibold text-[color:var(--n-50)] hover:opacity-90 disabled:opacity-50"
            >
              {submit.isPending ? 'Sending…' : 'Send'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
