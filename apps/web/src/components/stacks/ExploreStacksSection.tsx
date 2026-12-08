import { HomeIcons, LoadingState } from '@nevarro/ui';
import { useExploreStacks } from '@nevarro/hooks';
import { CommunityStackCard } from './CommunityStackCard';

/**
 * "Explore stacks" — the community discovery grid of public stacks other people
 * curated, ranked by saves/views/recency. Rendered in the Discover space; hides
 * itself entirely when there's nothing to show yet (no empty shell).
 */
export function ExploreStacksSection() {
  const query = useExploreStacks();
  const stacks = query.data?.stacks ?? [];

  if (query.isLoading) {
    return (
      <section className="mb-11">
        <SectionHeader />
        <LoadingState ariaLabel="Loading community stacks" />
      </section>
    );
  }

  if (stacks.length === 0) return null;

  return (
    <section className="mb-11">
      <SectionHeader />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {stacks.map((stack) => (
          <CommunityStackCard key={stack.id} stack={stack} />
        ))}
      </div>
    </section>
  );
}

function SectionHeader() {
  return (
    <div className="mb-4 flex items-center gap-2.5">
      <span
        className="grid h-8 w-8 place-items-center rounded-xl"
        style={{
          backgroundColor: 'color-mix(in srgb, var(--success) 14%, transparent)',
          color: 'var(--success)',
        }}
        aria-hidden
      >
        <HomeIcons.Compass size={17} strokeWidth={1.8} />
      </span>
      <h2 className="text-[15px] font-semibold text-[color:var(--n-900)]">Explore stacks</h2>
      <span className="text-xs text-[color:var(--text-muted)]">curated by the community</span>
    </div>
  );
}
