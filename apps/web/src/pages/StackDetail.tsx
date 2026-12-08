import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import type { DragEndEvent, DragStartEvent } from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  EmptyState,
  ErrorState,
  HomeIcons,
  InlineEdit,
  LoadingState,
  NoDataIllustration,
  Spinner,
} from '@nevarro/ui';
import {
  useAddStackItem,
  useDeleteStack,
  useRemoveStackItem,
  useReorderStackItems,
  useStack,
  useSubscribeToStack,
  useUpdateStack,
} from '@nevarro/hooks';
import type { AddStackItemInput, StackItem } from '@nevarro/api-client';
import { NewsletterLogo } from '../components/inbox/NewsletterLogo';
import { ShareStackDialog } from '../components/stacks/ShareStackDialog';
import { StackReviewPanel } from '../components/stacks/StackReviewPanel';
import { DragHandle, NewsletterLibraryPanel } from '../components/stacks/NewsletterLibraryPanel';
import {
  STACK_ITEM_LIST_DROP_ID,
  isNewsletterDrag,
  parseDragId,
  stackItemDragId,
} from '../lib/stacks/dnd';
import { useToast } from '../lib/toast';

const BACK_TO_STACKS = '/home?space=stacks';

/**
 * "3 newsletters" only while every row is one. A stack that mixes in a pinned
 * edition is counting two different kinds of thing, and calling one newsletter
 * plus one edition "2 newsletters" is simply untrue.
 */
function countLabel(items: StackItem[]): string {
  if (items.some((item) => item.kind === 'EDITION')) return `${items.length} items`;
  return `${items.length} ${items.length === 1 ? 'newsletter' : 'newsletters'}`;
}

/**
 * A single stack's detail + editor: rename it, reorder / annotate / remove its
 * newsletters, and "Subscribe to all" in one tap. Reached from the "My stacks"
 * grid; back-links into the Stacks space that owns it.
 *
 * Ordering is a drag, and the Move up / Move down chevrons stay beside it. They
 * are not redundant: dnd-kit's keyboard sensor needs the reader to know to press
 * space on a handle first, and the buttons are the discoverable version of the
 * same operation. Both drive the one `useReorderStackItems` mutation.
 */
export function StackDetailPage() {
  const { id = '' } = useParams();
  const stackQuery = useStack(id);
  const update = useUpdateStack(id);
  const removeItem = useRemoveStackItem(id);
  const reorder = useReorderStackItems(id);
  const subscribeAll = useSubscribeToStack(id);
  const del = useDeleteStack();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  const addItem = useAddStackItem(id);
  const [dragging, setDragging] = useState<{ kind: string; label: string } | null>(null);

  const stack = stackQuery.data;
  const items = stack?.items ?? [];

  // A 6px threshold, so a plain click still reaches the note input and the
  // remove button underneath the row rather than starting a drag.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function move(index: number, dir: -1 | 1) {
    const next = [...items];
    const target = index + dir;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target]!, next[index]!];
    reorder.mutate(next.map((i) => i.id));
  }

  function addToStack(input: AddStackItemInput) {
    // Idempotent upsert on (stackId, domain), so a double-drop is harmless.
    addItem.mutate(input, {
      onSuccess: () => showToast({ variant: 'success', message: `Added ${input.name}` }),
      onError: () => showToast({ variant: 'error', message: 'Couldn’t add. Please try again.' }),
    });
  }

  function onDragStart(event: DragStartEvent) {
    const parsed = parseDragId(event.active.id);
    if (!parsed) return;
    const data = event.active.data.current as { name?: string } | undefined;
    const label = data?.name ?? items.find((item) => item.id === parsed.id)?.name ?? 'Newsletter';
    setDragging({ kind: parsed.kind, label });
  }

  function onDragEnd(event: DragEndEvent) {
    setDragging(null);
    const active = parseDragId(event.active.id);
    const overId = event.over?.id;
    if (!active || overId == null) return;

    // `isNewsletterDrag` already excludes `stack-item` — a reorder, not an add.
    if (isNewsletterDrag(active.kind)) {
      // Anywhere on the list counts — the row it happened to land on is not a
      // meaningful target when the gesture means "put this in the stack".
      const over = parseDragId(overId);
      if (overId !== STACK_ITEM_LIST_DROP_ID && over?.kind !== 'stack-item') return;
      const input = (event.active.data.current as { input?: AddStackItemInput } | undefined)?.input;
      if (input) addToStack(input);
      return;
    }

    if (active.kind === 'stack-item') {
      const over = parseDragId(overId);
      if (over?.kind !== 'stack-item' || over.id === active.id) return;
      const from = items.findIndex((item) => item.id === active.id);
      const to = items.findIndex((item) => item.id === over.id);
      if (from < 0 || to < 0) return;
      reorder.mutate(arrayMove(items, from, to).map((item) => item.id));
    }
  }

  function onSubscribeAll() {
    if (items.length === 0) return;
    subscribeAll.mutate(undefined, {
      onSuccess: (res) =>
        showToast({
          variant: 'success',
          message:
            res.subscribed === res.total
              ? `Subscribed to all ${res.total} newsletters`
              : `Subscribed to ${res.subscribed} of ${res.total} newsletters`,
        }),
      onError: () =>
        showToast({ variant: 'error', message: 'Couldn’t subscribe. Please try again.' }),
    });
  }

  function onDelete() {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    del.mutate(id, {
      onSuccess: () => {
        showToast({ variant: 'info', message: 'Stack deleted' });
        navigate(BACK_TO_STACKS);
      },
      onError: () => showToast({ variant: 'error', message: 'Couldn’t delete the stack.' }),
    });
  }

  return (
    <div className="mx-auto max-w-[860px] px-6 pb-24 pt-8 sm:px-10">
      <Link
        to={BACK_TO_STACKS}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-[color:var(--text-muted)] hover:text-[color:var(--n-900)]"
      >
        <HomeIcons.ArrowLeft size={16} strokeWidth={1.8} />
        Stacks
      </Link>

      {stackQuery.isLoading ? (
        <div className="mt-10">
          <LoadingState ariaLabel="Loading stack" />
        </div>
      ) : stackQuery.isError || !stack ? (
        <div className="mt-10">
          <ErrorState
            title="Couldn’t load this stack"
            description="It may have been deleted, or something went wrong."
            cta={
              <Link
                to={BACK_TO_STACKS}
                className="inline-flex rounded-md border border-[color:var(--n-300)] px-4 py-2 text-sm font-medium text-[color:var(--n-900)] hover:bg-[color:var(--n-100)]"
              >
                Back to Stacks
              </Link>
            }
          />
        </div>
      ) : (
        <>
          <header className="mt-6 flex items-start gap-4">
            <span
              className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-[color:var(--n-200)] text-3xl"
              aria-hidden
            >
              {stack.coverEmoji || <HomeIcons.Layers size={26} aria-hidden="true" />}
            </span>
            <div className="min-w-0 flex-1">
              <InlineEdit
                value={stack.title}
                onSave={(title) => {
                  const trimmed = title.trim();
                  if (trimmed && trimmed !== stack.title) update.mutate({ title: trimmed });
                }}
                ariaLabel="Stack title"
                maxLength={120}
                className="text-2xl font-semibold tracking-tight text-[color:var(--n-900)]"
              />
              <div className="mt-1">
                <InlineEdit
                  value={stack.description ?? ''}
                  onSave={(description) =>
                    update.mutate({ description: description.trim() || null })
                  }
                  ariaLabel="Stack description"
                  maxLength={500}
                  placeholder="Add a description…"
                  className="text-sm text-[color:var(--text-muted)]"
                />
              </div>
            </div>
          </header>

          <div className="mt-5 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={onSubscribeAll}
              disabled={items.length === 0 || subscribeAll.isPending}
              data-testid="subscribe-all"
              className="inline-flex items-center gap-2 rounded-full bg-[color:var(--accent)] px-4 py-2.5 text-[13px] font-semibold text-[color:var(--n-50)] transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {subscribeAll.isPending ? (
                <Spinner />
              ) : (
                <HomeIcons.Check size={15} strokeWidth={2.2} />
              )}
              Subscribe to all
            </button>
            <button
              type="button"
              onClick={() => setShareOpen(true)}
              data-testid="share-stack"
              className="inline-flex items-center gap-2 rounded-full border border-[color:var(--n-300)] px-4 py-2.5 text-[13px] font-semibold text-[color:var(--n-700)] transition-colors hover:bg-[color:var(--n-100)] hover:text-[color:var(--n-900)]"
            >
              <HomeIcons.Share2 size={15} strokeWidth={1.8} />
              {stack.visibility === 'PRIVATE' ? 'Share' : 'Shared'}
            </button>
            <span className="text-sm text-[color:var(--text-muted)]">{countLabel(items)}</span>
            <button
              type="button"
              onClick={onDelete}
              onBlur={() => setConfirmDelete(false)}
              data-testid="delete-stack"
              className="ml-auto rounded-md px-2.5 py-1.5 text-xs font-semibold text-[color:var(--text-muted)] hover:text-[color:var(--danger)]"
            >
              {confirmDelete ? 'Click again to delete' : 'Delete stack'}
            </button>
          </div>

          {/* Above the item list: what these newsletters are actually saying
              this week. Renders nothing until there's a real review. */}
          <div className="mt-8">
            <StackReviewPanel stackId={id} />
          </div>

          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            onDragCancel={() => setDragging(null)}
          >
            <div className="mt-6 grid gap-8 lg:grid-cols-[1fr_300px] lg:items-start">
              <StackItemList
                items={items}
                stackId={id}
                onMove={move}
                onRemove={(itemId) => removeItem.mutate(itemId)}
              />

              <div className="lg:sticky lg:top-6">
                <NewsletterLibraryPanel
                  excludeDomains={items.map((item) => item.domain)}
                  onAdd={addToStack}
                  addLabel={`Add to ${stack.title}`}
                />
              </div>
            </div>

            {/* Follows the cursor while the source row stays put and fades. */}
            <DragOverlay>
              {dragging ? (
                <div
                  data-testid="drag-overlay"
                  className="flex items-center gap-2 rounded-2xl border border-[color:var(--accent)] bg-[color:var(--n-100)] px-3 py-2 text-sm font-semibold text-[color:var(--n-900)] shadow-lg"
                >
                  {dragging.label}
                </div>
              ) : null}
            </DragOverlay>
          </DndContext>

          <ShareStackDialog open={shareOpen} onClose={() => setShareOpen(false)} stack={stack} />
        </>
      )}
    </div>
  );
}

/**
 * The ordered item list, and the drop target for a newsletter dragged in from
 * the panel. It is a droppable in its own right so an empty stack — which has
 * no rows to aim at — still accepts a drop.
 */
function StackItemList({
  items,
  stackId,
  onMove,
  onRemove,
}: {
  items: StackItem[];
  stackId: string;
  onMove: (index: number, dir: -1 | 1) => void;
  onRemove: (itemId: string) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: STACK_ITEM_LIST_DROP_ID });

  return (
    <div
      ref={setNodeRef}
      data-testid="stack-item-list"
      className={
        'rounded-2xl transition-colors ' +
        (isOver ? 'outline-dashed outline-2 outline-offset-4 outline-[color:var(--accent)]' : '')
      }
    >
      {items.length === 0 ? (
        <EmptyState
          variant="first-run"
          illustration={<NoDataIllustration />}
          title="No newsletters yet"
          description="Drag one across from “Your newsletters”, or find something new in Discover."
          cta={
            <Link
              to="/home?space=discover"
              className="inline-flex rounded-md bg-[color:var(--accent)] px-4 py-2 text-sm font-medium text-[color:var(--n-50)] hover:opacity-90"
            >
              Browse Discover →
            </Link>
          }
        />
      ) : (
        <SortableContext
          items={items.map((item) => stackItemDragId(item.id))}
          strategy={verticalListSortingStrategy}
        >
          <ul className="flex flex-col gap-2">
            {items.map((item, index) => (
              <StackItemRow
                key={item.id}
                stackId={stackId}
                item={item}
                isFirst={index === 0}
                isLast={index === items.length - 1}
                onMoveUp={() => onMove(index, -1)}
                onMoveDown={() => onMove(index, 1)}
                onRemove={() => onRemove(item.id)}
              />
            ))}
          </ul>
        </SortableContext>
      )}
    </div>
  );
}

function StackItemRow({
  stackId,
  item,
  isFirst,
  isLast,
  onMoveUp,
  onMoveDown,
  onRemove,
}: {
  stackId: string;
  item: StackItem;
  isFirst: boolean;
  isLast: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onRemove: () => void;
}) {
  // Note editing reuses the idempotent add-item upsert (keyed by domain). We
  // resend every denormalized field so none of them get clobbered to null.
  const addItem = useAddStackItem(stackId);
  const [note, setNote] = useState(item.note ?? '');
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: stackItemDragId(item.id),
  });

  function commitNote() {
    const next = note.trim();
    if ((item.note ?? '') === next) return;
    addItem.mutate({
      domain: item.domain,
      name: item.name,
      description: item.description,
      signupUrl: item.signupUrl,
      platform: item.platform,
      category: item.category,
      senderId: item.senderId,
      note: next || null,
    });
  }

  // An EDITION row leads with the subject and says which publication it came
  // from underneath; a NEWSLETTER row is the publication itself. Same list,
  // because a stack is one curated sequence either way.
  const isEdition = item.kind === 'EDITION';
  const primary = isEdition ? (item.title ?? item.name) : item.name;
  const meta = isEdition ? item.name : (item.category ?? item.domain);

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      data-testid={`stack-item-${item.id}`}
      className={
        'flex items-center gap-3 rounded-2xl border bg-[color:var(--n-100)] p-3 ' +
        (isDragging
          ? 'z-10 border-[color:var(--accent)] opacity-80'
          : 'border-[color:var(--n-200)]')
      }
    >
      <DragHandle {...attributes} {...listeners} label={`Reorder ${item.name}`} />

      <div className="flex flex-col">
        <button
          type="button"
          onClick={onMoveUp}
          disabled={isFirst}
          aria-label="Move up"
          className="grid h-5 w-5 place-items-center rounded text-[color:var(--text-muted)] hover:text-[color:var(--n-900)] disabled:opacity-30"
        >
          <HomeIcons.ChevronRight size={14} strokeWidth={2} className="-rotate-90" />
        </button>
        <button
          type="button"
          onClick={onMoveDown}
          disabled={isLast}
          aria-label="Move down"
          className="grid h-5 w-5 place-items-center rounded text-[color:var(--text-muted)] hover:text-[color:var(--n-900)] disabled:opacity-30"
        >
          <HomeIcons.ChevronRight size={14} strokeWidth={2} className="rotate-90" />
        </button>
      </div>

      <NewsletterLogo domain={item.domain} name={item.name} size={38} />

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          {isEdition ? (
            <span
              data-testid={`stack-item-edition-${item.id}`}
              className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--accent) 14%, transparent)',
                color: 'var(--accent)',
              }}
            >
              Edition
            </span>
          ) : null}
          <span
            data-testid="stack-item-name"
            className="truncate text-sm font-semibold text-[color:var(--n-900)]"
          >
            {primary}
          </span>
        </div>
        {meta ? (
          <div className="truncate text-xs text-[color:var(--text-muted)]">{meta}</div>
        ) : null}
        <input
          value={note}
          onChange={(e) => setNote(e.target.value.slice(0, 500))}
          onBlur={commitNote}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
          placeholder="Add a note…"
          aria-label={`Note for ${item.name}`}
          className="mt-1 w-full rounded bg-transparent text-xs text-[color:var(--n-700)] outline-none placeholder:text-[color:var(--text-muted)] focus:bg-[color:var(--n-50)] focus:px-2 focus:py-1"
        />
      </div>

      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${item.name}`}
        data-testid={`remove-item-${item.id}`}
        className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[color:var(--text-muted)] hover:bg-[color:var(--n-200)] hover:text-[color:var(--danger)]"
      >
        <HomeIcons.Plus size={16} strokeWidth={2} className="rotate-45" />
      </button>
    </li>
  );
}
