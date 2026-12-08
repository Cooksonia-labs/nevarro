import { useEffect, useState } from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import type { DragEndEvent, DragStartEvent } from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { HomeIcons } from '@nevarro/ui';
import { useAddToAnyStack, useStacks } from '@nevarro/hooks';
import type { AddStackItemInput } from '@nevarro/api-client';
import { NewsletterLibraryPanel } from '../stacks/NewsletterLibraryPanel';
import { AddToStackDialog } from '../stacks/AddToStackDialog';
import { isNewsletterDrag, parseDragId, stackCollisionDetection } from '../../lib/stacks/dnd';
import { useToast } from '../../lib/toast';
import { MyStacksSection } from '../stacks/MyStacksSection';
import { SavedStacksSection } from '../stacks/SavedStacksSection';
import { ExploreStacksSection } from '../stacks/ExploreStacksSection';
import { StacksRollupPanel } from '../stacks/StacksRollupPanel';
import { StacksIntro } from '../stacks/StacksIntro';
import { hasSeenStacksIntro, markStacksIntroSeen } from '../../lib/stacks/intro-seen';

/**
 * The Stacks space — user-curated newsletter collections, given their own place
 * in the rail.
 *
 * The three halves of the feature shipped into two different spaces: the stacks
 * you make and the ones you save sat at the top of Library (under a search box
 * aimed at issues, not collections), and the community shelf sat inside
 * Discover. Curating, sharing and browsing are one activity, so they live
 * together here; Library goes back to being about what you've read.
 *
 * Deep links are unchanged — a stack still opens at `/stacks/:id` and a shared
 * one at `/stack/:token`. This is the index those pages return to.
 *
 * First open runs the `StacksIntro` walkthrough once per browser: three empty
 * shelves don't explain what a stack is *for*, and the demo does. It stays
 * reachable afterwards from the "How stacks work" button in the header.
 */
export function StacksSpace() {
  const stacksQuery = useStacks();
  const count = stacksQuery.data?.stacks.length ?? 0;
  const [introOpen, setIntroOpen] = useState(false);
  const [draggingName, setDraggingName] = useState<string | null>(null);
  /** The newsletter whose "which stack?" dialog is open, if any. */
  const [pickingFor, setPickingFor] = useState<AddStackItemInput | null>(null);
  const addToStack = useAddToAnyStack();
  const { showToast } = useToast();

  // 6px, so a click on a card still navigates to the stack.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  // Run the demo on the first visit only. Marked seen on open, not on finish —
  // a reader who dismisses it half-way has made their choice.
  useEffect(() => {
    if (hasSeenStacksIntro()) return;
    markStacksIntroSeen();
    setIntroOpen(true);
  }, []);

  function onDragEnd(event: DragEndEvent) {
    setDraggingName(null);
    const active = parseDragId(event.active.id);
    const over = parseDragId(event.over?.id);
    if (!isNewsletterDrag(active?.kind) || over?.kind !== 'stack') return;

    const data = event.active.data.current as { input?: AddStackItemInput } | undefined;
    if (!data?.input) return;
    const title = stacksQuery.data?.stacks.find((s) => s.id === over.id)?.title ?? 'stack';

    addToStack.mutate(
      { stackId: over.id, input: data.input },
      {
        onSuccess: () =>
          showToast({ variant: 'success', message: `Added ${data.input!.name} to ${title}` }),
        onError: () => showToast({ variant: 'error', message: 'Couldn’t add. Please try again.' }),
      },
    );
  }

  function onDragStart(event: DragStartEvent) {
    const data = event.active.data.current as { name?: string } | undefined;
    setDraggingName(data?.name ?? 'Newsletter');
  }

  return (
    // Wider than the usual 860px once the newsletter panel is beside the grid.
    // At 860px the panel leaves ~250px per stack card and the titles truncate to
    // "Morning re…". The 860px cap is there for prose line length; this is a
    // browsing grid, so it can have the room. Below `lg` the panel stacks under
    // the grid and the normal width applies.
    <div className="mx-auto max-w-[860px] px-6 pb-24 pt-10 sm:px-10 lg:max-w-[1180px]">
      <header className="mb-8">
        <div className="text-xs font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
          Stacks{count > 0 ? ` · ${count} yours` : ''}
        </div>
        <h1 className="mt-1.5 text-3xl font-semibold tracking-tight text-[color:var(--n-900)]">
          Collections you curate
        </h1>
        <p className="mt-2 max-w-[52ch] text-sm text-[color:var(--text-muted)]">
          Group the newsletters that belong together, share a stack as a link, and browse what other
          readers have put together.
        </p>
        <button
          type="button"
          onClick={() => setIntroOpen(true)}
          data-testid="stacks-intro-replay"
          className="mt-3.5 inline-flex items-center gap-1.5 rounded-full border border-[color:var(--n-300)] px-3 py-1.5 text-[13px] font-semibold text-[color:var(--n-700)] transition-colors hover:bg-[color:var(--n-100)] hover:text-[color:var(--n-900)]"
        >
          <HomeIcons.Sparkles size={14} strokeWidth={1.8} />
          How stacks work
        </button>
      </header>

      <StacksRollupPanel />

      {/* "My stacks" and the newsletter panel share one drag context so a
          newsletter can be dropped straight onto a card. The community shelves
          below are outside it — you cannot add to someone else's stack. */}
      <DndContext
        sensors={sensors}
        collisionDetection={stackCollisionDetection}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragCancel={() => setDraggingName(null)}
      >
        <div className="grid gap-8 lg:grid-cols-[1fr_300px] lg:items-start">
          <MyStacksSection />
          <div className="lg:sticky lg:top-6">
            {/* Click fallback: unlike the detail page there is no single target
                stack here, so the plus opens the existing "which stack?" dialog
                rather than guessing. Drag is never the only way in. */}
            <NewsletterLibraryPanel onAdd={setPickingFor} addLabel="Add to a stack" />
          </div>
        </div>

        <DragOverlay>
          {draggingName ? (
            <div
              data-testid="drag-overlay"
              className="flex items-center gap-2 rounded-2xl border border-[color:var(--accent)] bg-[color:var(--n-100)] px-3 py-2 text-sm font-semibold text-[color:var(--n-900)] shadow-lg"
            >
              {draggingName}
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      <SavedStacksSection />
      <ExploreStacksSection />

      {pickingFor ? (
        <AddToStackDialog open onClose={() => setPickingFor(null)} newsletter={pickingFor} />
      ) : null}

      <StacksIntro open={introOpen} onClose={() => setIntroOpen(false)} />
    </div>
  );
}
