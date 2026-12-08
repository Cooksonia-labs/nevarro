import { HomeIcons } from '@nevarro/ui';
import { useSavedStacks } from '@nevarro/hooks';
import { CommunityStackCard } from './CommunityStackCard';

/**
 * "Saved stacks" — public stacks the user follows, shown in the Library space
 * beneath their own stacks. Hides itself when the user hasn't saved any.
 */
export function SavedStacksSection() {
  const query = useSavedStacks();
  const stacks = query.data?.stacks ?? [];

  if (query.isLoading || stacks.length === 0) return null;

  return (
    <section className="mb-9">
      <div className="mb-4 flex items-center gap-2.5">
        <span
          className="grid h-8 w-8 place-items-center rounded-xl"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--success) 14%, transparent)',
            color: 'var(--success)',
          }}
          aria-hidden
        >
          <HomeIcons.BookOpen size={17} strokeWidth={1.8} />
        </span>
        <h2 className="text-[15px] font-semibold text-[color:var(--n-900)]">Saved stacks</h2>
        <span className="rounded-full bg-[color:var(--n-200)] px-2 py-0.5 text-xs font-semibold text-[color:var(--text-muted)]">
          {stacks.length}
        </span>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {stacks.map((stack) => (
          <CommunityStackCard key={stack.id} stack={stack} />
        ))}
      </div>
    </section>
  );
}
