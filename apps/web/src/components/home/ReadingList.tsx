import { type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { HomeIcons, Skeleton } from '@nevarro/ui';
import type { IssueListItem } from '@nevarro/api-client';
import { useMotionEnabled } from '../../lib/delight/motion';
import { SenderAvatar } from './SenderAvatar';
import { compactLengthText, rowTimeLabel } from './home-format';
import type { HomeGroup } from './useHomeReading';
import { useStackDrag } from '../../lib/stacks/stack-drag';

/**
 * Row geometry, shared by the real row and its skeleton so nothing shifts —
 * the same contract `RecentlySavedRail`'s `CARD_MIN_H` holds for its cards.
 *
 * It does double duty. The skeleton was already 8px shorter than a loaded row
 * before this change, so the list twitched on every load; adding a third line
 * to the row would have widened that to ~36px per row. And because plenty of
 * editions carry no snippet, a floor is what keeps a snippet-less row the same
 * height as its neighbours instead of leaving the column ragged.
 *
 * 28 (py-3.5) + 18 (sender) + 2 + 25 (18px subject at leading-snug) + 2 + 20
 * (14px snippet) = 95. Move any of those and move this.
 */
const ROW_MIN_H = 'min-h-[95px]';

interface ReadingListProps {
  groups: HomeGroup[];
  activeId: string | null;
  exitingIds: Set<string>;
  loading: boolean;
  markAllPending: boolean;
  onOpen: (issueId: string) => void;
  onSave: (issueId: string) => void;
  onSnooze: (issueId: string) => void;
  onArchive: (issueId: string) => void;
  onMarkAll: () => void;
  onSetActive: (issueId: string) => void;
  onAddToStack: (item: IssueListItem) => void;
}

/**
 * "More to read" — the rest of the inbox as an airy, grouped list. Rows are
 * real links to the reader (so cmd-click opens a new tab), reveal save / snooze
 * / archive on hover, and carry the inbox's undoable-archive exit. Skeletons on
 * load; a quiet "all caught up" when nothing's left.
 */
export function ReadingList({
  groups,
  activeId,
  exitingIds,
  loading,
  markAllPending,
  onOpen,
  onSave,
  onSnooze,
  onArchive,
  onMarkAll,
  onSetActive,
  onAddToStack,
}: ReadingListProps) {
  const motion = useMotionEnabled();
  const hasRows = groups.some((g) => g.items.length > 0);

  return (
    <section className="mb-8">
      <div className="mb-3 flex items-center gap-2">
        <span className="inline-flex text-[color:var(--accent)]">
          <HomeIcons.BookOpen size={15} strokeWidth={1.8} />
        </span>
        <h2 className="text-[13px] font-bold uppercase tracking-wide text-[color:var(--text-muted)]">
          More to read
        </h2>
        {hasRows ? (
          <button
            type="button"
            onClick={onMarkAll}
            disabled={markAllPending}
            className="ml-auto text-[12.5px] font-semibold text-[color:var(--accent)] hover:underline disabled:opacity-50"
          >
            Mark all read
          </button>
        ) : null}
      </div>

      {loading ? (
        <ul aria-label="Loading" className="flex flex-col gap-1">
          {Array.from({ length: 6 }).map((_, i) => (
            <li key={i} className={`flex items-center gap-4 px-2 py-3.5 ${ROW_MIN_H}`}>
              <Skeleton width={36} height={36} className="!rounded-[11px]" shimmer={motion} />
              {/* Three bars, because a loaded row is now three lines. A skeleton
                  that is shorter than the thing it stands in for makes the list
                  jump the moment the query resolves. */}
              <div className="flex flex-1 flex-col gap-1.5">
                <Skeleton width="40%" height={10} shimmer={motion} />
                <Skeleton width="70%" height={15} shimmer={motion} />
                <Skeleton width="55%" height={11} shimmer={motion} />
              </div>
            </li>
          ))}
        </ul>
      ) : !hasRows ? (
        <div className="flex flex-col items-center gap-3 py-12 text-center">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-[color:var(--success)]/[0.12] text-[color:var(--success)]">
            <HomeIcons.Check size={24} strokeWidth={1.9} />
          </span>
          <p className="text-[15px] font-semibold text-[color:var(--n-900)]">
            You’re all caught up
          </p>
          <p className="text-sm text-[color:var(--text-muted)]">
            Nothing left to read. New editions arrive as they’re published.
          </p>
        </div>
      ) : (
        groups.map((group) => (
          <div key={group.key}>
            <div className="mb-1 mt-4 px-2 text-[12px] font-bold uppercase tracking-wide text-[color:var(--text-muted)]">
              {group.label}
            </div>
            <ul role="list" className="flex flex-col">
              {group.items.map((it) => (
                <ReadRow
                  key={it.id}
                  item={it}
                  active={it.id === activeId}
                  exiting={motion && exitingIds.has(it.id)}
                  onOpen={onOpen}
                  onSave={onSave}
                  onSnooze={onSnooze}
                  onArchive={onArchive}
                  onSetActive={onSetActive}
                  onAddToStack={onAddToStack}
                />
              ))}
            </ul>
          </div>
        ))
      )}
    </section>
  );
}

function ReadRow({
  item,
  active,
  exiting,
  onOpen,
  onSave,
  onSnooze,
  onArchive,
  onSetActive,
  onAddToStack,
}: {
  item: IssueListItem;
  active: boolean;
  exiting: boolean;
  onOpen: (id: string) => void;
  onSave: (id: string) => void;
  onSnooze: (id: string) => void;
  onArchive: (id: string) => void;
  onSetActive: (id: string) => void;
  onAddToStack: (item: IssueListItem) => void;
}) {
  const { press } = useStackDrag();

  // The row is the drag handle, but the hover actions inside it are not — a
  // press on "Archive" is a press on a button, not the start of a gesture.
  const handlePointerDown = (e: ReactPointerEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    press(
      {
        domain: item.sender.domain,
        name: item.sender.fromName,
        senderId: item.sender.id,
        category: item.sender.category,
        subject: item.subject,
      },
      e,
    );
  };
  const unread = item.state === 'unread';
  const rt = compactLengthText(item);
  const time = rowTimeLabel(item.receivedAt);

  const handleClick = (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey) return; // let the browser open a new tab
    e.preventDefault();
    onOpen(item.id);
  };

  return (
    <li
      onPointerDown={handlePointerDown}
      data-drag-issue-id={item.id}
      className={[
        `group relative flex items-center gap-4 rounded-2xl px-2 py-3.5 transition-all ${ROW_MIN_H}`,
        exiting ? 'pointer-events-none -translate-x-3 opacity-0' : '',
        active ? 'bg-[color:var(--n-100)]' : 'hover:bg-[color:var(--n-100)]',
      ].join(' ')}
    >
      <a
        href={`/issue/${item.id}`}
        data-issue-id={item.id}
        // Chrome starts a *native* link drag on press-and-move over an anchor,
        // which fires `pointercancel` and tears down the pointer stream this
        // row's drag depends on. The row still navigates on click; it just no
        // longer offers itself to the OS as a draggable URL.
        draggable={false}
        onClick={handleClick}
        onMouseEnter={() => onSetActive(item.id)}
        // Without this the link's accessible name is every scrap of text inside
        // it run together — and now that the snippet lives in here, that means
        // up to 200 characters of body copy read out as the name of the link.
        // `RecentlySavedRail` hit exactly this and fixed it the same way. Axe
        // will not flag it: an overlong accessible name is not a violation.
        aria-label={`Open “${item.subject}”`}
        className="flex min-w-0 flex-1 items-center gap-4 focus:outline-none"
      >
        <SenderAvatar
          id={item.sender.id}
          name={item.sender.fromName}
          domain={item.sender.domain}
          size={36}
        />
        <span className="min-w-0 flex-1">
          <span className="mb-0.5 flex items-center gap-2 text-[12px] text-[color:var(--text-muted)]">
            {item.costCents ? (
              <span
                aria-hidden
                className="h-1.5 w-1.5 flex-none rounded-full bg-[color:var(--spend)]"
                title="Paid"
              />
            ) : null}
            <span className="truncate">{item.sender.fromName}</span>
          </span>
          <span
            className={[
              'block truncate text-lg leading-snug tracking-tight text-[color:var(--n-900)]',
              unread ? 'font-semibold' : 'font-medium',
            ].join(' ')}
          >
            {item.subject}
          </span>
          {/* The edition's own words. `snippet` has been on `IssueListItem` and
              populated on every list response all along, and only the classic
              /inbox row ever rendered it — so the surface people actually land
              on gave a letter nothing to say for itself.

              `truncate`, not `line-clamp-2`, so a three-word snippet and a
              200-character one produce the same row; `ROW_MIN_H` on the <li> is
              what keeps a row with no snippet the same height as one with. */}
          {item.snippet ? (
            <span className="mt-0.5 block truncate text-sm text-[color:var(--text-muted)]">
              {item.snippet}
            </span>
          ) : null}
        </span>
      </a>

      <span className="flex-none text-[12px] text-[color:var(--text-muted)] group-focus-within:hidden group-hover:hidden">
        {time}
        {rt ? ` · ${rt}` : ''}
      </span>
      {/* `group-focus-within` is not decoration. These actions were reachable
          by hover only, so a keyboard or screen-reader user could not get to
          Save, Snooze, Archive *or* "Add to stack" at all — which would have
          made the drag the only route to a stack, exactly the regression
          `followups/4.14-a11y-design-qa.md` warns against. */}
      <span className="hidden flex-none gap-1 group-focus-within:flex group-hover:flex">
        <RowAction label="Save" onClick={() => onSave(item.id)}>
          <HomeIcons.BookOpen size={15} strokeWidth={1.7} />
        </RowAction>
        <RowAction label="Snooze" onClick={() => onSnooze(item.id)}>
          <HomeIcons.Clock size={15} strokeWidth={1.7} />
        </RowAction>
        <RowAction label="Archive" onClick={() => onArchive(item.id)}>
          <HomeIcons.Archive size={15} strokeWidth={1.7} />
        </RowAction>
        {/* The non-pointer route to the same thing as a drag. Dragging must
            never be the only way to put an edition on a stack, and this is a
            real focusable button opening a real dialog. */}
        <RowAction label="Add to stack" onClick={() => onAddToStack(item)}>
          <HomeIcons.Layers size={15} strokeWidth={1.7} />
        </RowAction>
      </span>
    </li>
  );
}

function RowAction({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className="grid h-9 w-9 place-items-center rounded-xl border border-[color:var(--n-200)] bg-[color:var(--n-50)] text-[color:var(--text-muted)] transition-colors hover:border-[color:var(--n-400)] hover:text-[color:var(--n-900)]"
    >
      {children}
    </button>
  );
}
