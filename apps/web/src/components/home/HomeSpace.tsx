import { useCallback, useMemo, useState } from 'react';
import { EmptyInboxIllustration, EmptyState, HomeIcons } from '@nevarro/ui';
import { useStacks } from '@nevarro/hooks';
import type { AddStackItemInput, IssueListItem } from '@nevarro/api-client';
import { greetingFor } from './home-format';
import { useHomeReading } from './useHomeReading';
import { PinnedStackCard } from './PinnedStackCard';
import { StartHereHero } from './StartHereHero';
import { UpNextQueue } from './UpNextQueue';
import { RecentlySavedRail } from './RecentlySavedRail';
import { InsightLine } from './InsightLine';
import { ReadingList } from './ReadingList';
import type { SpaceId } from './spaces';
import { StackDragProvider } from '../../lib/stacks/stack-drag';
import { useAddToStackDrop } from '../../lib/stacks/use-add-to-stack-drop';
import { StackDropTray } from '../stacks/StackDropTray';
import { AddToStackDialog } from '../stacks/AddToStackDialog';

/**
 * The reading Home — the top pick to start with, an "up next" queue, at-a-glance
 * insights, and the rest of the inbox as an airy list. Wired to the real taste,
 * issues, stats and subscriptions hooks; carries the inbox's save delight,
 * undoable archive and keyboard control (see `useHomeReading`).
 */
export function HomeSpace({
  name,
  onOpenSpace,
  onOpenReader,
  onOpenPalette,
}: {
  /** First name, or null when the address yields nothing name-like. */
  name: string | null;
  onOpenSpace: (id: SpaceId) => void;
  onOpenReader: (issueId: string) => void;
  onOpenPalette: () => void;
}) {
  const home = useHomeReading({ onOpenReader });

  // Drag-to-stack. The menu action below opens the same dialog Discover uses,
  // so the pointer gesture is additive and never the only route.
  const stacksQuery = useStacks();
  const stackTitleFor = useCallback(
    (stackId: string) =>
      stacksQuery.data?.stacks.find((st) => st.id === stackId)?.title ?? 'your stack',
    [stacksQuery.data],
  );
  const onDrop = useAddToStackDrop(stackTitleFor);
  const [stackTarget, setStackTarget] = useState<AddStackItemInput | null>(null);
  const openAddToStack = useCallback((item: IssueListItem) => {
    setStackTarget({
      domain: item.sender.domain,
      name: item.sender.fromName,
      senderId: item.sender.id,
      ...(item.sender.category ? { category: item.sender.category } : {}),
    });
  }, []);

  const now = useMemo(() => new Date(), []);
  const dateLabel = now.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });

  return (
    <StackDragProvider onDrop={onDrop}>
      <div className="mx-auto max-w-[860px] px-6 pb-24 pt-10 sm:px-10">
        <header className="mb-9 flex flex-wrap items-center gap-4">
          <div>
            <div className="text-xs font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
              {dateLabel}
            </div>
            <h1 className="mt-1.5 text-3xl font-semibold tracking-tight text-[color:var(--n-900)]">
              {greetingFor(now)}
              {name ? `, ${name}` : ''}
            </h1>
          </div>
          <button
            type="button"
            onClick={onOpenPalette}
            className="ml-auto inline-flex items-center gap-2 rounded-full border border-[color:var(--n-300)] bg-[color:var(--n-100)] px-3.5 py-2 text-[13px] text-[color:var(--text-muted)] transition-colors hover:border-[color:var(--n-400)]"
          >
            <HomeIcons.Search size={15} />
            Search or jump to
            <kbd className="rounded border border-[color:var(--n-300)] bg-[color:var(--n-200)] px-1.5 py-0.5 font-mono text-[11px]">
              ⌘K
            </kbd>
          </button>
        </header>

        {home.hasNoNewsletters ? (
          <EmptyState
            variant="first-run"
            illustration={<EmptyInboxIllustration />}
            title="Your reading home is ready"
            description="Add your first newsletter and it’ll land here. Search by topic, writer, or publication."
            cta={
              // Stays inside the Home shell, like "Find more" in UpNextQueue —
              // a brand-new reader shouldn't be thrown out to a bare route the
              // first time they act on the app.
              <button
                type="button"
                onClick={() => onOpenSpace('discover')}
                className="inline-flex rounded-md bg-[color:var(--accent)] px-4 py-2 text-sm font-medium text-[color:var(--n-50)] hover:opacity-90"
              >
                Browse newsletters →
              </button>
            }
          />
        ) : (
          <>
            {/* Above the hero on purpose: a pinned stack is the reader saying
              "this is what I'm working through", which outranks our pick. */}
            <PinnedStackCard />

            {home.pick ? (
              <StartHereHero
                pick={home.pick}
                onRead={home.openIssue}
                onFeedback={home.sendPickFeedback}
              />
            ) : null}

            <UpNextQueue
              items={home.queue}
              onOpen={home.openIssue}
              onFindMore={() => onOpenSpace('discover')}
            />

            {/* Directly after Up next so the two rails sit adjacent: they are
                the same component, and neighbouring them is what makes that
                legible rather than a claim. */}
            <RecentlySavedRail
              onOpen={home.openIssue}
              onOpenLibrary={() => onOpenSpace('library')}
            />

            <InsightLine
              streakDays={home.insights.streakDays}
              spendLabel={home.insights.spendLabel}
              prunable={home.insights.prunable}
              highImportance={home.insights.highImportance}
              onOpenSpace={onOpenSpace}
            />

            <ReadingList
              groups={home.groups}
              activeId={home.activeId}
              exitingIds={home.exitingIds}
              loading={home.listLoading}
              markAllPending={home.markAllPending}
              onOpen={home.openIssue}
              onSave={home.save}
              onSnooze={home.snooze}
              onArchive={home.archive}
              onMarkAll={home.markAll}
              onSetActive={home.setActiveId}
              onAddToStack={openAddToStack}
            />
          </>
        )}
      </div>

      {/* Only rendered mid-drag; the a11y route is the row's "Add to stack". */}
      <StackDropTray />

      {stackTarget ? (
        <AddToStackDialog open onClose={() => setStackTarget(null)} newsletter={stackTarget} />
      ) : null}
    </StackDragProvider>
  );
}
