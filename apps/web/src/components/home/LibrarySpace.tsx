import { useState } from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import type { DragEndEvent, DragStartEvent } from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { SpaceIntroButton } from './space-intros/SpaceIntroButton';
import {
  EmptyState,
  ErrorState,
  HomeIcons,
  LoadingState,
  NoDataIllustration,
  X,
} from '@nevarro/ui';
import {
  useAddToAnyStack,
  useIssueCounts,
  useIssueEvent,
  useIssues,
  useLibrary,
  useRemoveFromLibrary,
  useStacks,
  useSubscriptions,
} from '@nevarro/hooks';
import type { AddStackItemInput, IssueListItem } from '@nevarro/api-client';
import { useDebouncedValue } from '../../lib/use-debounced-value';
import { DragHandle } from '../stacks/NewsletterLibraryPanel';
import { StackDropPanel } from '../stacks/StackDropPanel';
import { AddToStackDialog } from '../stacks/AddToStackDialog';
import {
  editionItemInputForIssue,
  isStackableSender,
  issueDragId,
  parseDragId,
  stackCollisionDetection,
  stackItemInputForIssue,
} from '../../lib/stacks/dnd';

/** What the "add to a stack" control hands upward: the publication, and the
 *  same read pinned as itself. The dialog lets the reader pick. */
interface StackPick {
  newsletter: AddStackItemInput;
  edition: { input: AddStackItemInput; subject: string };
}
import { useToast } from '../../lib/toast';
import { SenderAvatar } from './SenderAvatar';
import { compactLengthText, rowTimeLabel } from './home-format';
import { RetryButton } from './RetryButton';

const SHELF_PREVIEW = 6;

/**
 * The Library space — "Your second brain". Search across everything received,
 * plus the two real shelves (Saved and Up next) and browse-by-category, all on
 * the issues hooks (`useIssues` filters/search/category + `useIssueCounts` for
 * the shelf badges). Rows open the in-Home reader overlay. Notes, collections,
 * reading goals, the knowledge graph and offline (brief #25/#26/#19/#18/#32)
 * need new backend and are left to follow-ups.
 */
export function LibrarySpace({ onOpenReader }: { onOpenReader: (issueId: string) => void }) {
  const [input, setInput] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const query = useDebouncedValue(input, 250).trim();

  const counts = useIssueCounts();
  const subs = useSubscriptions();
  const stacksQuery = useStacks();
  const addToAnyStack = useAddToAnyStack();
  const { showToast } = useToast();
  const [draggingName, setDraggingName] = useState<string | null>(null);
  /** The read whose "which stack?" dialog is open — the non-drag route in.
   *  Carries both shapes: the publication, and the edition itself. */
  const [pickingFor, setPickingFor] = useState<{
    newsletter: AddStackItemInput;
    edition: { input: AddStackItemInput; subject: string };
  } | null>(null);
  // 6px, so a plain click still opens the read rather than starting a drag.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const kept = useLibrary();
  const removeFromLibrary = useRemoveFromLibrary();
  const saved = useIssues({ filter: 'saved', sort: 'newest' });
  const upNext = useIssues({ filter: 'unread', sort: 'newest' });
  const openEvent = useIssueEvent({ filter: 'all', sort: 'newest' });

  const categories = subs.data?.categories ?? [];
  const keptItems = kept.data?.items ?? [];
  const savedItems = saved.data?.pages.flatMap((p) => p.items) ?? [];
  const upNextItems = upNext.data?.pages.flatMap((p) => p.items) ?? [];
  const resultsMode = query.length > 0 || category !== null;

  function open(id: string) {
    openEvent.mutate({ issueId: id, type: 'OPENED' });
    onOpenReader(id);
  }

  function pickCategory(cat: string) {
    setInput('');
    setCategory(cat);
  }

  function clearResults() {
    setInput('');
    setCategory(null);
  }

  /**
   * Put a read into a stack as **both** the edition and its publication.
   *
   * Dropping a specific read is ambiguous — you might mean "keep this piece" or
   * "follow this publication" — and a drag cannot ask. So it does both: the
   * pinned edition, and the publication for context. Both writes are idempotent
   * (the newsletter upserts on domain, the edition on its issue key), so
   * dragging a second read from the same publication adds one row, not two.
   *
   * Sequential rather than parallel: they land at the end of the stack in
   * order, and the publication going first reads as the heading for the edition
   * under it. A partial failure is reported as one — a stack that silently got
   * half of what you dropped is worse than being told.
   */
  async function addToStack(
    stackId: string,
    newsletter: AddStackItemInput,
    edition?: AddStackItemInput,
  ) {
    const title = stacksQuery.data?.stacks.find((s) => s.id === stackId)?.title ?? 'stack';
    try {
      await addToAnyStack.mutateAsync({ stackId, input: newsletter });
      if (edition) await addToAnyStack.mutateAsync({ stackId, input: edition });
      showToast({
        variant: 'success',
        message: edition
          ? `Added this edition and ${newsletter.name} to ${title}`
          : `Added ${newsletter.name} to ${title}`,
      });
    } catch {
      showToast({ variant: 'error', message: 'Couldn’t add. Please try again.' });
    }
  }

  function onDragStart(event: DragStartEvent) {
    const data = event.active.data.current as { name?: string } | undefined;
    setDraggingName(data?.name ?? 'Newsletter');
  }

  function onDragEnd(event: DragEndEvent) {
    setDraggingName(null);
    const active = parseDragId(event.active.id);
    const over = parseDragId(event.over?.id);
    if (active?.kind !== 'issue' || over?.kind !== 'stack') return;
    const data = event.active.data.current as
      | { input?: AddStackItemInput; edition?: AddStackItemInput }
      | undefined;
    if (data?.input) void addToStack(over.id, data.input, data.edition);
  }

  return (
    // Wider than the usual 860px once the stacks panel sits beside the shelves;
    // below `lg` the panel stacks underneath and the reading width applies.
    <div className="mx-auto max-w-[860px] px-6 pb-24 pt-10 sm:px-10 lg:max-w-[1180px]">
      <header className="mb-8">
        <div className="text-xs font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
          Library{counts.data ? ` · ${counts.data.all} issues` : ''}
        </div>
        <h1 className="mt-1.5 text-3xl font-semibold tracking-tight text-[color:var(--n-900)]">
          Your second brain
        </h1>
        <div className="mt-3.5">
          <SpaceIntroButton label="How the Library works" />
        </div>
      </header>

      {/* Home renders one space at a time, so a Library row has nothing to be
          dragged *onto* unless the targets are on this screen too. Hence the
          stacks panel beside the shelves, sharing one drag context. */}
      <DndContext
        sensors={sensors}
        collisionDetection={stackCollisionDetection}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragCancel={() => setDraggingName(null)}
      >
        <div className="grid gap-8 lg:grid-cols-[1fr_300px] lg:items-start">
          <div className="min-w-0">
            <div className="mb-9 flex items-center gap-2.5 rounded-2xl border border-[color:var(--n-300)] bg-[color:var(--n-100)] px-4 py-3 focus-within:border-[color:var(--accent)]">
              <HomeIcons.Search
                size={18}
                strokeWidth={1.8}
                className="text-[color:var(--text-muted)]"
              />
              <input
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  setCategory(null);
                }}
                placeholder="Search everything you’ve ever received…"
                aria-label="Search your library"
                className="min-w-0 flex-1 bg-transparent text-sm text-[color:var(--n-900)] outline-none placeholder:text-[color:var(--text-muted)]"
              />
              {resultsMode ? (
                <button
                  type="button"
                  onClick={clearResults}
                  className="rounded-lg px-2 py-1 text-xs font-semibold text-[color:var(--text-muted)] hover:text-[color:var(--n-900)]"
                >
                  Clear
                </button>
              ) : null}
            </div>

            {resultsMode ? (
              <LibraryResults
                query={query}
                category={category}
                onOpen={open}
                onClear={clearResults}
                onAddToStack={setPickingFor}
              />
            ) : (
              <>
                {/* Above Saved on purpose: keeping is a deliberate act, where saving
              is a transient state that the next archive silently overwrites. */}
                <Shelf
                  title="Kept"
                  tone="var(--accent)"
                  icon={<HomeIcons.LayoutGrid size={17} strokeWidth={1.8} />}
                  count={keptItems.length}
                  items={keptItems}
                  loading={kept.isLoading}
                  emptyText="Nothing kept yet — file a saved edition and it stays put, even after you archive it."
                  onOpen={open}
                  onAddToStack={setPickingFor}
                  onRemove={(id) => removeFromLibrary.mutate(id)}
                />
                <Shelf
                  title="Saved"
                  tone="var(--spend)"
                  icon={<HomeIcons.BookOpen size={17} strokeWidth={1.8} />}
                  count={counts.data?.saved ?? savedItems.length}
                  items={savedItems}
                  loading={saved.isLoading}
                  emptyText="Nothing saved yet — tap Save on a read to keep it here."
                  onOpen={open}
                  onAddToStack={setPickingFor}
                />
                <Shelf
                  title="Up next"
                  tone="var(--accent)"
                  icon={<HomeIcons.Clock size={17} strokeWidth={1.8} />}
                  count={counts.data?.unread ?? upNextItems.length}
                  items={upNextItems}
                  loading={upNext.isLoading}
                  emptyText="You’re all caught up."
                  onOpen={open}
                  onAddToStack={setPickingFor}
                />

                {categories.length > 0 ? (
                  <section className="mb-4">
                    <h2 className="mb-4 text-[13px] font-bold uppercase tracking-wide text-[color:var(--text-muted)]">
                      Browse by category
                    </h2>
                    <div className="flex flex-wrap gap-2">
                      {categories.map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => pickCategory(c)}
                          className="rounded-full border border-[color:var(--n-300)] bg-[color:var(--n-100)] px-3.5 py-2 text-[13px] font-medium text-[color:var(--n-700)] transition-colors hover:border-[color:var(--accent)] hover:text-[color:var(--n-900)]"
                        >
                          {c}
                        </button>
                      ))}
                    </div>
                  </section>
                ) : null}
              </>
            )}
          </div>

          <div className="lg:sticky lg:top-6">
            <StackDropPanel />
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

      {pickingFor ? (
        <AddToStackDialog
          open
          onClose={() => setPickingFor(null)}
          newsletter={pickingFor.newsletter}
          edition={pickingFor.edition}
        />
      ) : null}
    </div>
  );
}

function LibraryResults({
  query,
  category,
  onOpen,
  onClear,
  onAddToStack,
}: {
  query: string;
  category: string | null;
  onOpen: (id: string) => void;
  onClear: () => void;
  onAddToStack: (pick: StackPick) => void;
}) {
  const results = useIssues({
    filter: 'all',
    sort: 'newest',
    ...(query ? { search: query } : {}),
    ...(category ? { category } : {}),
  });
  const items = results.data?.pages.flatMap((p) => p.items) ?? [];
  const label = category ? `Category · ${category}` : `Results for “${query}”`;

  return (
    <section>
      <div className="mb-4 flex items-center gap-3">
        <h2 className="text-[13px] font-bold uppercase tracking-wide text-[color:var(--text-muted)]">
          {label}
        </h2>
        {!results.isLoading && !results.isError ? (
          <span className="text-[11px] text-[color:var(--text-muted)]">
            {items.length}
            {results.hasNextPage ? '+' : ''} found
          </span>
        ) : null}
      </div>

      {results.isLoading ? (
        <LoadingState ariaLabel="Searching your library" />
      ) : results.isError ? (
        // Without this a failed search renders "No matches" and prints "0
        // found" above it — telling the reader their library is empty when the
        // request simply failed.
        <ErrorState
          title="Couldn’t search your library"
          cta={<RetryButton onClick={() => results.refetch()} />}
        />
      ) : items.length === 0 ? (
        <EmptyState
          variant="filtered"
          illustration={<NoDataIllustration />}
          title="No matches"
          description="Nothing in your library matches that yet. Try a different search or category."
          cta={
            <button
              type="button"
              onClick={onClear}
              className="inline-flex rounded-md border border-[color:var(--n-300)] px-4 py-2 text-sm font-medium text-[color:var(--n-900)] hover:bg-[color:var(--n-100)]"
            >
              Clear
            </button>
          }
        />
      ) : (
        <ul className="flex flex-col">
          {items.map((it) => (
            <LibraryRow key={it.id} item={it} onOpen={onOpen} onAddToStack={onAddToStack} />
          ))}
        </ul>
      )}
    </section>
  );
}

function Shelf({
  title,
  tone,
  icon,
  count,
  items,
  loading,
  emptyText,
  onOpen,
  onAddToStack,
  onRemove,
}: {
  title: string;
  tone: string;
  icon: React.ReactNode;
  count: number;
  items: IssueListItem[];
  loading: boolean;
  emptyText: string;
  onOpen: (id: string) => void;
  onAddToStack: (pick: StackPick) => void;
  onRemove?: ((id: string) => void) | undefined;
}) {
  const preview = items.slice(0, SHELF_PREVIEW);
  return (
    <section className="mb-9">
      <div className="mb-3 flex items-center gap-2.5">
        <span
          className="grid h-8 w-8 place-items-center rounded-xl"
          style={{ backgroundColor: `color-mix(in srgb, ${tone} 14%, transparent)`, color: tone }}
          aria-hidden
        >
          {icon}
        </span>
        <h2 className="text-[15px] font-semibold text-[color:var(--n-900)]">{title}</h2>
        <span className="rounded-full bg-[color:var(--n-200)] px-2 py-0.5 text-xs font-semibold text-[color:var(--text-muted)]">
          {count}
        </span>
      </div>

      {loading ? (
        <LoadingState ariaLabel={`Loading ${title}`} />
      ) : preview.length === 0 ? (
        <p className="px-3 text-sm text-[color:var(--text-muted)]">{emptyText}</p>
      ) : (
        <>
          <ul className="flex flex-col">
            {preview.map((it) => (
              <LibraryRow
                key={it.id}
                item={it}
                onOpen={onOpen}
                onAddToStack={onAddToStack}
                onRemove={onRemove}
              />
            ))}
          </ul>
          {count > preview.length ? (
            <p className="mt-1 px-3 text-xs text-[color:var(--text-muted)]">
              Showing {preview.length} of {count}
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}

function LibraryRow({
  item,
  onOpen,
  onAddToStack,
  onRemove,
}: {
  item: IssueListItem;
  onOpen: (id: string) => void;
  onAddToStack: (pick: StackPick) => void;
  /** Present only on the Kept shelf — filing is the only shelf you can undo. */
  onRemove?: ((id: string) => void) | undefined;
}) {
  const unread = item.state === 'unread';
  const rt = compactLengthText(item);
  const time = rowTimeLabel(item.receivedAt);
  // Web clips and the welcome issue hang off per-user synthetic senders, which
  // are plumbing rather than publications — there is no newsletter to stack.
  const stackable = isStackableSender(item.sender.domain);
  const stackInput = stackItemInputForIssue(item);
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: issueDragId(item.id),
    disabled: !stackable,
    data: {
      input: stackInput,
      edition: editionItemInputForIssue(item),
      name: item.sender.fromName,
    },
  });

  return (
    <li
      ref={setNodeRef}
      data-testid={`library-row-${item.id}`}
      className={'group/row relative ' + (isDragging ? 'opacity-40' : '')}
    >
      <button
        type="button"
        onClick={() => onOpen(item.id)}
        // Without this the row's accessible name is every scrap of text in it
        // run together — sender, subject, date, read time — which reads badly
        // and collides with the remove control's own subject-bearing name.
        aria-label={`Open \u201C${item.subject}\u201D`}
        className={`group flex w-full items-center gap-3.5 rounded-2xl py-3 pl-3 text-left transition-colors hover:bg-[color:var(--n-100)] ${onRemove ? 'pr-[6.5rem]' : 'pr-[4.5rem]'}`}
      >
        <SenderAvatar
          id={item.sender.id}
          name={item.sender.fromName}
          domain={item.sender.domain}
          size={38}
        />
        <div className="min-w-0 flex-1">
          {/* One step, not two: these are dense shelf rows sitting under a 15px
              shelf heading, so the 18px used on Home's main list would out-shout
              the shelf that contains them. */}
          <div className="truncate text-base font-semibold text-[color:var(--n-900)]">
            {item.subject}
          </div>
          <div className="truncate text-xs text-[color:var(--text-muted)]">
            {item.sender.fromName} · {time}
            {rt ? ` · ${rt}` : ''}
          </div>
        </div>
        {unread ? (
          <span
            className="h-2 w-2 flex-none rounded-full bg-[color:var(--accent)]"
            aria-label="Unread"
          />
        ) : null}
      </button>
      {/* Every control here is a **sibling** of the row button, never nested: a
          <button> inside a <button> is invalid HTML and browsers disagree about
          which one a click reaches — the same rule PinnedStackCard follows.
          Named with the sender so several rows stay distinguishable. */}
      {stackable ? (
        <>
          <button
            type="button"
            onClick={() =>
              onAddToStack({
                newsletter: stackInput,
                edition: { input: editionItemInputForIssue(item), subject: item.subject },
              })
            }
            aria-label={`Add ${item.sender.fromName} to a stack`}
            data-testid={`library-add-to-stack-${item.id}`}
            className={`absolute ${onRemove ? 'right-11' : 'right-3'} top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-[color:var(--text-muted)] opacity-0 transition-opacity hover:bg-[color:var(--n-200)] hover:text-[color:var(--n-900)] focus-visible:opacity-100 group-hover/row:opacity-100`}
          >
            <HomeIcons.Layers size={15} strokeWidth={1.8} aria-hidden />
          </button>
          <DragHandle
            {...attributes}
            {...listeners}
            label={`Drag ${item.sender.fromName} to a stack`}
            className={`absolute ${onRemove ? 'right-[4.75rem]' : 'right-10'} top-1/2 -translate-y-1/2 opacity-0 transition-opacity focus-visible:opacity-100 group-hover/row:opacity-100`}
          />
        </>
      ) : null}
      {onRemove ? (
        <button
          type="button"
          onClick={() => onRemove(item.id)}
          aria-label={`Remove \u201C${item.subject}\u201D from library`}
          className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-[color:var(--text-muted)] opacity-0 transition-opacity hover:bg-[color:var(--n-200)] hover:text-[color:var(--n-900)] focus-visible:opacity-100 group-hover/row:opacity-100"
        >
          <X size={15} strokeWidth={1.8} aria-hidden />
        </button>
      ) : null}
    </li>
  );
}
