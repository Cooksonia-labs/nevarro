import { useState } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { HomeIcons, LoadingState } from '@nevarro/ui';
import { useCreateStack, useStacks } from '@nevarro/hooks';
import type { StackSummary } from '@nevarro/api-client';
import { NewsletterLogo } from '../inbox/NewsletterLogo';
import { stackDropId } from '../../lib/stacks/dnd';

/**
 * Your stacks, as drop targets — the other half of the Stacks drag.
 *
 * The Stacks space has "Your newsletters" beside the stack grid; this is the
 * mirror, for surfaces that hold something droppable rather than a stack. It
 * exists because Home renders exactly one space at a time: without a target on
 * the *same* screen there is nothing to drag a Library row onto.
 *
 * Deliberately compact — it is a target, not a browsing surface. The stack's own
 * page is a click away and this panel does not compete with it.
 */
export function StackDropPanel({ hint }: { hint?: string }) {
  const stacksQuery = useStacks();
  const create = useCreateStack();
  const [title, setTitle] = useState('');
  const stacks = stacksQuery.data?.stacks ?? [];

  function onCreate(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed || create.isPending) return;
    create.mutate({ title: trimmed }, { onSuccess: () => setTitle('') });
  }

  return (
    <section aria-labelledby="stack-drop-panel" data-testid="stack-drop-panel">
      <h2
        id="stack-drop-panel"
        className="mb-1 text-[13px] font-bold uppercase tracking-wide text-[color:var(--text-muted)]"
      >
        Your stacks
      </h2>
      <p className="mb-3 text-sm text-[color:var(--text-muted)]">
        {hint ?? 'Drop a read here to keep its newsletter in a stack.'}
      </p>

      {stacksQuery.isLoading ? (
        <LoadingState ariaLabel="Loading your stacks" />
      ) : (
        <ul className="flex flex-col gap-2">
          {stacks.map((stack) => (
            <StackTarget key={stack.id} stack={stack} />
          ))}
        </ul>
      )}

      {/* Inline rather than a dialog: a reader mid-drag who finds they have no
          stack to drop into should not have to abandon the gesture, open a
          modal, and start again. */}
      <form onSubmit={onCreate} className="mt-2 flex items-center gap-2">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value.slice(0, 120))}
          placeholder="New stack…"
          aria-label="New stack name"
          data-testid="stack-drop-new-title"
          className="min-w-0 flex-1 rounded-xl border border-dashed border-[color:var(--n-300)] bg-transparent px-3 py-2 text-sm text-[color:var(--n-900)] outline-none placeholder:text-[color:var(--text-muted)] focus:border-[color:var(--accent)]"
        />
        <button
          type="submit"
          disabled={!title.trim() || create.isPending}
          data-testid="stack-drop-create"
          className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-[color:var(--n-300)] text-[color:var(--n-700)] transition-colors hover:border-[color:var(--accent)] hover:text-[color:var(--n-900)] disabled:opacity-40"
          aria-label="Create stack"
        >
          <HomeIcons.Plus size={16} strokeWidth={2} />
        </button>
      </form>
    </section>
  );
}

function StackTarget({ stack }: { stack: StackSummary }) {
  const { setNodeRef, isOver } = useDroppable({ id: stackDropId(stack.id) });

  return (
    <li
      ref={setNodeRef}
      data-testid={`stack-drop-${stack.id}`}
      className={
        'flex items-center gap-3 rounded-2xl border bg-[color:var(--n-100)] p-3 transition-colors ' +
        (isOver
          ? 'border-[color:var(--accent)] outline-dashed outline-2 outline-offset-2 outline-[color:var(--accent)]'
          : 'border-[color:var(--n-200)]')
      }
    >
      <span
        className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[color:var(--n-200)] text-lg"
        aria-hidden
      >
        {stack.coverEmoji || <HomeIcons.Layers size={18} aria-hidden="true" />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold text-[color:var(--n-900)]">
          {stack.title}
        </div>
        <div className="text-xs text-[color:var(--text-muted)]">
          {stack.itemCount} {stack.itemCount === 1 ? 'newsletter' : 'newsletters'}
        </div>
      </div>
      {stack.previewDomains.length > 0 ? (
        <div className="flex items-center -space-x-2" aria-hidden>
          {stack.previewDomains.slice(0, 3).map((domain) => (
            <span key={domain} className="rounded-full ring-2 ring-[color:var(--n-100)]">
              <NewsletterLogo domain={domain} name={domain} size={20} />
            </span>
          ))}
        </div>
      ) : null}
    </li>
  );
}
