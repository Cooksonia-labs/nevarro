import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { HomeIcons, LoadingState } from '@nevarro/ui';
import { useStacks } from '@nevarro/hooks';
import { StackCard } from './StackCard';
import { CreateStackDialog } from './CreateStackDialog';

/**
 * "My stacks" — the Library-space home for user-curated newsletter collections.
 * A grid of the user's stacks plus a "New stack" tile. Empty by default; a
 * fresh account sees just the create tile.
 */
export function MyStacksSection() {
  const stacksQuery = useStacks();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);

  const stacks = stacksQuery.data?.stacks ?? [];

  return (
    <section className="mb-9">
      <div className="mb-4 flex items-center gap-2.5">
        <span
          className="grid h-8 w-8 place-items-center rounded-xl"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--accent) 14%, transparent)',
            color: 'var(--accent)',
          }}
          aria-hidden
        >
          <HomeIcons.LayoutGrid size={17} strokeWidth={1.8} />
        </span>
        <h2 className="text-[15px] font-semibold text-[color:var(--n-900)]">My stacks</h2>
        {stacks.length > 0 ? (
          <span className="rounded-full bg-[color:var(--n-200)] px-2 py-0.5 text-xs font-semibold text-[color:var(--text-muted)]">
            {stacks.length}
          </span>
        ) : null}
      </div>

      {stacksQuery.isLoading ? (
        <LoadingState ariaLabel="Loading your stacks" />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {stacks.map((stack) => (
            <StackCard key={stack.id} stack={stack} />
          ))}
          <button
            type="button"
            onClick={() => setCreating(true)}
            data-testid="new-stack-tile"
            className="flex min-h-[92px] items-center justify-center gap-2 rounded-2xl border border-dashed border-[color:var(--n-300)] p-4 text-sm font-semibold text-[color:var(--n-700)] transition-colors hover:border-[color:var(--accent)] hover:text-[color:var(--n-900)]"
          >
            <HomeIcons.Plus size={17} strokeWidth={2} />
            New stack
          </button>
        </div>
      )}

      <CreateStackDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(stack) => navigate(`/stacks/${stack.id}`)}
      />
    </section>
  );
}
