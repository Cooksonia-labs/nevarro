import { useState } from 'react';
import { useUpdateInterests } from '@nevarro/hooks';
import { Spinner } from '@nevarro/ui';
import { InterestChips } from '../interests/InterestChips';

/**
 * First onboarding step: the user taps a few topics they care about. The picks
 * (lowercase category slugs) persist to `user.interests` and immediately seed
 * recommendation relevance — the very next Discover / starter feed leads with
 * popular senders in these categories, before any reading signal exists.
 *
 * Selection is optional: "Skip for now" continues with none. `onDone` fires
 * once the interests are persisted (or skipped) so the parent can advance to the
 * "Add newsletters" surface.
 */
export function InterestPicker({ onDone }: { onDone: () => void }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const updateInterests = useUpdateInterests();

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const persistAnd = (ids: string[]) => {
    // Best-effort: don't block first-run on the write. If it fails, the user
    // still lands in discovery; interests just stay empty.
    updateInterests.mutate(ids);
    onDone();
  };

  const count = selected.size;

  return (
    <div className="mx-auto flex min-h-full max-w-2xl flex-col justify-center px-6 py-12">
      <div className="text-center">
        <div className="text-xs font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
          Step 1 of 2
        </div>
        <h1 className="mt-2 text-3xl font-semibold text-[color:var(--n-900)]">
          What are you into?
        </h1>
        <p className="mx-auto mt-2 max-w-md text-sm text-[color:var(--text-muted)]">
          Pick a few topics and we’ll line up newsletters worth reading from day one. You can change
          these any time.
        </p>
      </div>

      <div className="mt-8">
        <InterestChips selected={selected} onToggle={toggle} className="justify-center" />
      </div>

      <div className="flex flex-col items-center gap-3 pt-12">
        <button
          type="button"
          disabled={count === 0 || updateInterests.isPending}
          onClick={() => persistAnd([...selected])}
          className="inline-flex min-w-[200px] items-center justify-center gap-2 rounded-full bg-[color:var(--accent)] px-6 py-3 text-sm font-semibold text-[color:var(--n-50)] transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          {updateInterests.isPending ? <Spinner /> : null}
          {count > 0 ? `Continue with ${count}` : 'Pick a few to continue'}
        </button>
        <button
          type="button"
          onClick={() => persistAnd([])}
          className="rounded-md px-3 py-1.5 text-sm font-medium text-[color:var(--text-muted)] hover:text-[color:var(--n-900)]"
        >
          Skip for now
        </button>
      </div>
    </div>
  );
}
