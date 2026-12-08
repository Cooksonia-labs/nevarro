import { useState } from 'react';
import { SettingsSection, Spinner } from '@nevarro/ui';
import { ApiError, FEEDBACK_MESSAGE_MAX } from '@nevarro/api-client';
import type { FeedbackCategory } from '@nevarro/api-client';
import { useSubmitFeedback } from '@nevarro/hooks';
import { useToast } from '../../lib/toast';

const CATEGORIES: { value: FeedbackCategory; label: string }[] = [
  { value: 'IDEA', label: 'Idea' },
  { value: 'BUG', label: 'Bug' },
  { value: 'OTHER', label: 'Other' },
];

const MAX_LEN = FEEDBACK_MESSAGE_MAX;

/**
 * Settings → Feedback. A private channel to the team, not a tracker.
 *
 * There is deliberately no history list and no published status: a submitter
 * who can watch their idea sit at "Planned" is owed a roadmap, and that's not a
 * promise the product makes. Submissions are stored and forwarded to the team's
 * inbox; a reply, if there is one, arrives by email.
 */
export function FeedbackSection() {
  const submit = useSubmitFeedback();
  const { showToast } = useToast();
  const [category, setCategory] = useState<FeedbackCategory>('IDEA');
  const [message, setMessage] = useState('');
  // Survives the toast. The only confirmation used to be a `success` toast,
  // which auto-dismisses after 3s — so a reader who looked away came back to a
  // cleared box and no evidence anything had been sent, which reads like the
  // form ate it. Sending is one-way (there is deliberately no submitter-facing
  // history), so this line is the entire receipt.
  const [sent, setSent] = useState(false);

  const trimmed = message.trim();
  const over = trimmed.length - MAX_LEN;
  const isOver = over > 0;
  const canSend = trimmed.length > 0 && !isOver && !submit.isPending;

  const send = () => {
    if (!canSend) return;
    submit.mutate(
      { category, message: trimmed },
      {
        onSuccess: () => {
          setMessage('');
          setCategory('IDEA');
          setSent(true);
          showToast({ variant: 'success', message: 'Thanks — we read every one of these.' });
        },
        // The server enforces the same cap. If it rejects on length anyway
        // (a stale tab against a lowered limit), say which rule was broken
        // rather than offering a retry that will fail identically.
        onError: (err) =>
          showToast({
            variant: 'error',
            message:
              err instanceof ApiError && err.status === 400
                ? `That’s too long to send — please trim it to ${MAX_LEN} characters or fewer.`
                : 'Couldn’t send your feedback — please try again.',
          }),
      },
    );
  };

  return (
    <SettingsSection
      id="feedback"
      title="Feedback"
      description="Tell us what to build next, or what’s broken. It goes straight to the team — nothing you send here is posted publicly."
    >
      <fieldset className="flex flex-col gap-3">
        <legend className="sr-only">Send feedback</legend>

        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Feedback category">
          {CATEGORIES.map((c) => {
            const active = c.value === category;
            return (
              <button
                key={c.value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setCategory(c.value)}
                className={[
                  'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                  active
                    ? 'border-transparent bg-[color:var(--accent)] text-[color:var(--n-50)]'
                    : 'border-[color:var(--n-200)] text-[color:var(--n-700)] hover:bg-[color:var(--n-200)]',
                ].join(' ')}
              >
                {c.label}
              </button>
            );
          })}
        </div>

        <label className="sr-only" htmlFor="feedback-message">
          Your feedback
        </label>
        {/* Deliberately no `maxLength` and no slice on change: clipping a long
            paste silently destroys the tail and the user sends a truncated
            thought believing it went whole. Over-length text is kept, counted,
            and refused with a reason until they trim it. */}
        <textarea
          id="feedback-message"
          data-testid="feedback-message"
          value={message}
          onChange={(e) => {
            setMessage(e.target.value);
            setSent(false);
          }}
          rows={3}
          aria-invalid={isOver}
          aria-describedby="feedback-count"
          placeholder="What would make Nevarro better?"
          className={[
            'w-full resize-y rounded-xl border bg-[color:var(--n-50)] px-3 py-2 text-sm text-[color:var(--n-900)] placeholder:text-[color:var(--text-muted)]',
            isOver ? 'border-[color:var(--danger)]' : 'border-[color:var(--n-200)]',
          ].join(' ')}
        />

        {isOver ? (
          <p
            role="alert"
            data-testid="feedback-too-long"
            className="text-xs text-[color:var(--danger)]"
          >
            {over.toLocaleString()} character{over === 1 ? '' : 's'} over the limit — trim it to{' '}
            {MAX_LEN.toLocaleString()} to send.
          </p>
        ) : null}

        {sent ? (
          <p
            role="status"
            data-testid="feedback-sent"
            className="text-xs font-medium text-[color:var(--success)]"
          >
            Sent — thanks. We read every one of these. There’s no reply here; if we follow up, it’ll
            be by email.
          </p>
        ) : null}

        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={!canSend}
            onClick={send}
            data-testid="feedback-send"
            className="inline-flex items-center justify-center gap-2 rounded-md bg-[color:var(--accent)] px-4 py-2 text-sm font-semibold text-[color:var(--n-50)] transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            {submit.isPending ? <Spinner /> : null}
            Send
          </button>
          <span
            id="feedback-count"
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
        </div>
      </fieldset>
    </SettingsSection>
  );
}
