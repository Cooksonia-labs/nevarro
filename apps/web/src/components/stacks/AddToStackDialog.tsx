import { useEffect, useState } from 'react';
import { HomeIcons, LoadingState } from '@nevarro/ui';
import { useAddToAnyStack, useStacks } from '@nevarro/hooks';
import type { AddStackItemInput, StackDetail } from '@nevarro/api-client';
import { useToast } from '../../lib/toast';
import { NewsletterLogo } from '../inbox/NewsletterLogo';
import { CreateStackDialog } from './CreateStackDialog';
import { StackSuggestions } from './StackSuggestions';

export interface AddToStackDialogProps {
  open: boolean;
  onClose: () => void;
  /** The newsletter to add — everything the item needs, denormalized. */
  newsletter: AddStackItemInput;
  /**
   * The same thing pinned as one specific edition, when the dialog was opened
   * from a read rather than from a publication. Present ⇒ the reader is offered
   * the choice, defaulting to the edition (they clicked a particular read).
   */
  edition?: { input: AddStackItemInput; subject: string } | undefined;
}

/** The stack a newsletter landed in, plus the domains it held at that moment —
 *  the frozen basis for "what else belongs here". Frozen on purpose: it must
 *  not shift as the reader adds from the suggestions list, or rows would
 *  vanish out from under the tap. */
interface AddedTarget {
  stackId: string;
  title: string;
  domains: string[];
}

/**
 * "Add to stack" — pick which of your stacks a newsletter goes into, or spin up
 * a new one. Adding is idempotent (re-adding the same domain is a no-op update),
 * so tapping a stack twice is harmless.
 *
 * Once the newsletter lands somewhere, the dialog turns into a small growth
 * moment: `StackSuggestions` offers a few more newsletters in the same category
 * so the stack becomes a subject worth reading, not a single bookmark.
 */
export function AddToStackDialog({ open, onClose, newsletter, edition }: AddToStackDialogProps) {
  const stacksQuery = useStacks();
  const addToStack = useAddToAnyStack();
  const { showToast } = useToast();
  const [added, setAdded] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState(false);
  const [target, setTarget] = useState<AddedTarget | null>(null);
  const [suggested, setSuggested] = useState<Set<string>>(new Set());
  /** What the reader is adding. Only meaningful when `edition` is present. */
  const [what, setWhat] = useState<'both' | 'edition' | 'newsletter'>('both');

  useEffect(() => {
    if (open) {
      setAdded(new Set());
      setTarget(null);
      setSuggested(new Set());
      // Matches what a drag does, so the two routes in agree.
      setWhat('both');
    }
  }, [open, newsletter.domain]);

  useEffect(() => {
    if (!open) return undefined;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const stacks = stacksQuery.data?.stacks ?? [];

  /**
   * What actually gets written. "Both" is two idempotent upserts, publication
   * first — the same thing a drag does, so the gesture and the menu cannot
   * disagree about what dropping a read means.
   */
  const toAdd: AddStackItemInput[] = !edition
    ? [newsletter]
    : what === 'both'
      ? [newsletter, edition.input]
      : what === 'edition'
        ? [edition.input]
        : [newsletter];

  async function addTo(stackId: string, title: string) {
    try {
      // Sequential, so "both" lands publication-then-edition in that order.
      let stack: StackDetail | undefined;
      for (const input of toAdd) {
        stack = await addToStack.mutateAsync({ stackId, input });
      }
      setAdded((prev) => new Set(prev).add(stackId));
      // First landing wins: suggestions widen the stack the newsletter went
      // into, and re-picking a second stack shouldn't reshuffle them.
      setTarget(
        (prev) =>
          prev ?? { stackId, title, domains: stack?.items.map((item) => item.domain) ?? [] },
      );
      showToast({ variant: 'success', message: `Added to ${title}` });
    } catch {
      showToast({ variant: 'error', message: 'Couldn’t add. Please try again.' });
    }
  }

  /** Add a suggested newsletter to the stack the reader just used. */
  function addSuggestion(input: AddStackItemInput) {
    if (!target) return;
    addToStack.mutate(
      { stackId: target.stackId, input },
      {
        onSuccess: () => {
          setSuggested((prev) => new Set(prev).add(input.domain.toLowerCase()));
          showToast({ variant: 'success', message: `Added ${input.name} to ${target.title}` });
        },
        onError: () => showToast({ variant: 'error', message: 'Couldn’t add. Please try again.' }),
      },
    );
  }

  function onCreated(stack: StackDetail) {
    setCreating(false);
    // Immediately drop the newsletter into the stack the user just made.
    addTo(stack.id, stack.title);
  }

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-to-stack-title"
        data-testid="add-to-stack-dialog"
        className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4 backdrop-blur-sm"
        onClick={onClose}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="material-strong flex max-h-[80vh] w-full max-w-md flex-col rounded-2xl border border-[color:var(--material-border)] p-6 shadow-xl"
        >
          <div className="flex items-center gap-3">
            <NewsletterLogo domain={newsletter.domain} name={newsletter.name} size={36} />
            <div className="min-w-0">
              <h2
                id="add-to-stack-title"
                className="truncate text-base font-semibold text-[color:var(--n-900)]"
              >
                Add “{newsletter.name}”
              </h2>
              <p className="text-sm text-[color:var(--text-muted)]">to a stack</p>
            </div>
          </div>

          {edition ? (
            <div
              role="radiogroup"
              aria-label="What to add"
              data-testid="add-to-stack-what"
              className="mt-4 flex gap-1 rounded-xl bg-[color:var(--n-200)] p-1"
            >
              <WhatButton
                selected={what === 'both'}
                onClick={() => setWhat('both')}
                testId="add-to-stack-what-both"
                label="Both"
              />
              <WhatButton
                selected={what === 'edition'}
                onClick={() => setWhat('edition')}
                testId="add-to-stack-what-edition"
                label="This edition"
              />
              <WhatButton
                selected={what === 'newsletter'}
                onClick={() => setWhat('newsletter')}
                testId="add-to-stack-what-newsletter"
                label="The newsletter"
              />
            </div>
          ) : null}

          {edition ? (
            <p className="mt-2 truncate text-xs text-[color:var(--text-muted)]">
              {what === 'both'
                ? `“${edition.subject}” and ${newsletter.name}`
                : what === 'edition'
                  ? `“${edition.subject}”`
                  : `Every future issue of ${newsletter.name}`}
            </p>
          ) : null}

          <button
            type="button"
            onClick={() => setCreating(true)}
            data-testid="add-to-stack-new"
            className="mt-4 inline-flex items-center gap-2 rounded-xl border border-dashed border-[color:var(--n-300)] px-3.5 py-2.5 text-sm font-semibold text-[color:var(--n-700)] transition-colors hover:border-[color:var(--accent)] hover:text-[color:var(--n-900)]"
          >
            <HomeIcons.Plus size={16} strokeWidth={2} />
            New stack
          </button>

          <div className="mt-3 min-h-0 flex-1 overflow-y-auto">
            {stacksQuery.isLoading ? (
              <LoadingState ariaLabel="Loading your stacks" />
            ) : stacks.length === 0 ? (
              <p className="px-1 py-6 text-center text-sm text-[color:var(--text-muted)]">
                No stacks yet — create your first one above.
              </p>
            ) : (
              <ul className="flex flex-col gap-1">
                {stacks.map((s) => {
                  const isAdded = added.has(s.id);
                  return (
                    <li key={s.id}>
                      <button
                        type="button"
                        onClick={() => addTo(s.id, s.title)}
                        disabled={isAdded}
                        data-testid={`add-to-stack-${s.id}`}
                        className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-[color:var(--n-100)] disabled:cursor-default"
                      >
                        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[color:var(--n-200)] text-lg">
                          {s.coverEmoji || <HomeIcons.Layers size={18} aria-hidden="true" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold text-[color:var(--n-900)]">
                            {s.title}
                          </span>
                          <span className="block text-xs text-[color:var(--text-muted)]">
                            {s.itemCount} {s.itemCount === 1 ? 'newsletter' : 'newsletters'}
                          </span>
                        </span>
                        {isAdded ? (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-[color:var(--success)]">
                            <HomeIcons.Check size={15} strokeWidth={2.2} />
                            Added
                          </span>
                        ) : (
                          <HomeIcons.Plus
                            size={16}
                            strokeWidth={2}
                            className="text-[color:var(--text-muted)]"
                          />
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            {target ? (
              <StackSuggestions
                category={newsletter.category}
                excludeDomains={[newsletter.domain, ...target.domains]}
                addedDomains={suggested}
                onAdd={addSuggestion}
                stackTitle={target.title}
              />
            ) : null}
          </div>

          <div className="mt-4 flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-[color:var(--n-300)] px-3 py-1.5 text-sm font-medium text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]"
            >
              Done
            </button>
          </div>
        </div>
      </div>

      <CreateStackDialog open={creating} onClose={() => setCreating(false)} onCreated={onCreated} />
    </>
  );
}

/** One half of the edition/newsletter segmented control. */
function WhatButton({
  selected,
  onClick,
  testId,
  label,
}: {
  selected: boolean;
  onClick: () => void;
  testId: string;
  label: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onClick}
      data-testid={testId}
      className={
        'flex-1 rounded-lg px-3 py-1.5 text-[13px] font-semibold transition-colors ' +
        (selected
          ? 'bg-[color:var(--n-50)] text-[color:var(--n-900)] shadow-sm'
          : 'text-[color:var(--text-muted)] hover:text-[color:var(--n-900)]')
      }
    >
      {label}
    </button>
  );
}
