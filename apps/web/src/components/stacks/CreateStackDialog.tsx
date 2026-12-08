import { useEffect, useRef, useState } from 'react';
import { useCreateStack } from '@nevarro/hooks';
import type { StackDetail } from '@nevarro/api-client';
import { useToast } from '../../lib/toast';
import { planLimitFromError } from '../../lib/plan';

export interface CreateStackDialogProps {
  open: boolean;
  onClose: () => void;
  /** Called with the freshly created stack (e.g. to navigate to it). */
  onCreated?: (stack: StackDetail) => void;
}

const TITLE_MAX = 120;

/**
 * Small counts read better as words in a sentence. Anything larger falls back
 * to the numeral rather than growing this table — the allowance is whatever the
 * server sent, not a number the client is allowed to assume.
 */
const STACK_COUNT_WORDS: Record<number, string> = { 1: 'one stack', 2: 'two stacks' };

/**
 * Create a new Stack — a named, curated list of newsletters. A title is all
 * that's required; the emoji is an optional cover for the grid card. Mirrors
 * the app's shared modal pattern (FeedbackDialog).
 */
export function CreateStackDialog({ open, onClose, onCreated }: CreateStackDialogProps) {
  const create = useCreateStack();
  const { showToast } = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState('');
  const [emoji, setEmoji] = useState('');

  useEffect(() => {
    if (open) {
      setTitle('');
      setEmoji('');
      create.reset();
      const id = requestAnimationFrame(() => inputRef.current?.focus());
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

  const trimmed = title.trim();
  const canCreate = trimmed.length > 0 && !create.isPending;

  function handleCreate() {
    if (!canCreate) return;
    create.mutate(
      { title: trimmed, ...(emoji.trim() ? { coverEmoji: emoji.trim() } : {}) },
      {
        onSuccess: (stack) => {
          onClose();
          onCreated?.(stack);
        },
        onError: (err) => {
          // Free accounts get a fixed allowance. Say so plainly and point at
          // the way out — a generic "try again" would send someone into a retry
          // loop against a limit that will never lift on its own. The count
          // comes off the server's 403 so it can never drift from the real cap.
          const limit = planLimitFromError(err);
          if (limit !== null) {
            showToast({
              variant: 'warning',
              message: `Free includes ${STACK_COUNT_WORDS[limit] ?? `${limit} stacks`}. Upgrade to Pro for unlimited stacks.`,
            });
            return;
          }
          showToast({ variant: 'error', message: 'Couldn’t create the stack. Please try again.' });
        },
      },
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-stack-title"
      data-testid="create-stack-dialog"
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="material-strong w-full max-w-md rounded-2xl border border-[color:var(--material-border)] p-6 shadow-xl"
      >
        <h2 id="create-stack-title" className="text-base font-semibold text-[color:var(--n-900)]">
          New stack
        </h2>
        <p className="mt-1 text-sm text-[color:var(--text-muted)]">
          Group newsletters you love — “My AI stack”, “Best investing reads”.
        </p>

        <div className="mt-4 flex items-start gap-2.5">
          <input
            value={emoji}
            onChange={(e) => setEmoji([...e.target.value].slice(0, 2).join(''))}
            aria-label="Cover emoji"
            placeholder="Optional"
            className="w-14 shrink-0 rounded-md border border-[color:var(--n-300)] bg-[color:var(--n-50)] px-2 py-2 text-center text-lg outline-none focus:border-[color:var(--accent)]"
          />
          <input
            ref={inputRef}
            value={title}
            onChange={(e) => setTitle(e.target.value.slice(0, TITLE_MAX))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleCreate();
            }}
            aria-label="Stack title"
            placeholder="Stack name"
            data-testid="create-stack-title-input"
            className="min-w-0 flex-1 rounded-md border border-[color:var(--n-300)] bg-[color:var(--n-50)] px-3 py-2 text-sm text-[color:var(--n-900)] placeholder:text-[color:var(--text-muted)] outline-none focus:border-[color:var(--accent)]"
          />
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-[color:var(--n-300)] px-3 py-1.5 text-sm font-medium text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleCreate}
            disabled={!canCreate}
            data-testid="create-stack-submit"
            className="rounded-md bg-[color:var(--accent)] px-4 py-1.5 text-sm font-semibold text-[color:var(--n-50)] hover:opacity-90 disabled:opacity-50"
          >
            {create.isPending ? 'Creating…' : 'Create stack'}
          </button>
        </div>
      </div>
    </div>
  );
}
