import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { IssueFilter, IssueListItem } from '@nevarro/api-client';
import { useMotionEnabled } from '../../lib/delight/motion';
import { DENSITY_HEIGHT_PX, type InboxDensity } from '../../lib/inbox/density';
import { buildRows, type IssueGroup, type InboxRow } from '../../lib/inbox/groups';
import { EmptyFolder } from './EmptyFolder';
import { GroupHeader, GROUP_HEADER_HEIGHT_PX, StickyGroupHeader } from './GroupHeaders';
import { IssueRow } from './IssueRow';

export interface InboxListProps {
  issues: IssueListItem[];
  filter: IssueFilter;
  search: string;
  activeId: string | null;
  selectedIds: Set<string>;
  /** Ids mid-archive: rendered with the slide-off animation until removed. */
  exitingIds: Set<string>;
  density: InboxDensity;
  onRowClick: (issueId: string, event: MouseEvent) => void;
  onQuickSave: (issueId: string) => void;
  onQuickSnooze: (issueId: string) => void;
  onQuickArchive: (issueId: string) => void;
  onLoadMore: () => void;
  hasMore: boolean;
  isLoadingMore: boolean;
}

export function InboxList({
  issues,
  filter,
  search,
  activeId,
  selectedIds,
  exitingIds,
  density,
  onRowClick,
  onQuickSave,
  onQuickSnooze,
  onQuickArchive,
  onLoadMore,
  hasMore,
  isLoadingMore,
}: InboxListProps) {
  const parentRef = useRef<HTMLDivElement>(null);
  const activeRowRef = useRef<string | null>(null);
  const rowHeight = DENSITY_HEIGHT_PX[density];
  const motionEnabled = useMotionEnabled();

  const rows: InboxRow[] = useMemo(() => buildRows(issues), [issues]);

  // When rows leave (an archive commits), let the survivors glide up to
  // close the gap — but only for a brief window, so the transform
  // transition never fights the virtualizer during normal scrolling.
  const [gliding, setGliding] = useState(false);
  const prevRowCount = useRef(rows.length);
  useEffect(() => {
    if (rows.length < prevRowCount.current && motionEnabled) {
      setGliding(true);
      const id = window.setTimeout(() => setGliding(false), 260);
      prevRowCount.current = rows.length;
      return () => window.clearTimeout(id);
    }
    prevRowCount.current = rows.length;
    return undefined;
  }, [rows.length, motionEnabled]);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: (index) => (rows[index]?.kind === 'header' ? GROUP_HEADER_HEIGHT_PX : rowHeight),
    overscan: 10,
    getItemKey: (index) => {
      const row = rows[index];
      if (!row) return index;
      return row.kind === 'header' ? row.id : row.issue.id;
    },
  });

  useEffect(() => {
    virtualizer.measure();
  }, [rowHeight, rows.length, virtualizer]);

  useEffect(() => {
    if (!activeId || activeRowRef.current === activeId) return;
    const firstRender = activeRowRef.current === null;
    activeRowRef.current = activeId;
    const idx = rows.findIndex((r) => r.kind === 'issue' && r.issue.id === activeId);
    if (idx >= 0) {
      virtualizer.scrollToIndex(idx, {
        align: 'auto',
        behavior: firstRender ? 'auto' : 'smooth',
      });
    }
  }, [activeId, rows, virtualizer]);

  useEffect(() => {
    const items = virtualizer.getVirtualItems();
    if (items.length === 0) return;
    const last = items[items.length - 1]!;
    if (hasMore && !isLoadingMore && last.index >= rows.length - 5) {
      onLoadMore();
    }
  }, [virtualizer, rows.length, hasMore, isLoadingMore, onLoadMore]);

  const virtualItems = virtualizer.getVirtualItems();
  const [stickyGroup, setStickyGroup] = useState<IssueGroup | null>(null);
  useEffect(() => {
    if (virtualItems.length === 0) {
      setStickyGroup(null);
      return;
    }
    // Work from the row actually at the top *edge* of the viewport —
    // virtualItems[0] is padded by overscan, so it can sit rows above
    // what's visible and pin the wrong group label.
    const offset = virtualizer.scrollOffset ?? 0;
    const topItem =
      virtualItems.find((vi) => vi.start <= offset && offset < vi.end) ?? virtualItems[0]!;
    const row = rows[topItem.index];
    if (!row) return;
    if (row.kind === 'header') {
      // The inline header itself is at the top edge — pinning a copy over
      // it would just double the label.
      setStickyGroup(null);
      return;
    }
    for (let i = topItem.index; i >= 0; i--) {
      const r = rows[i];
      if (r?.kind === 'header') {
        setStickyGroup(r.group);
        break;
      }
    }
  }, [virtualItems, rows, virtualizer]);

  if (issues.length === 0) {
    return (
      <div ref={parentRef} data-testid="inbox-list" className="h-full">
        <EmptyFolder filter={filter} search={search} />
      </div>
    );
  }

  return (
    <div
      ref={parentRef}
      role="list"
      aria-label="Inbox issues"
      data-testid="inbox-list"
      className="relative h-full overflow-auto"
    >
      <StickyGroupHeader group={stickyGroup} />
      {/* Virtualizer sizing + per-row positioning wrappers are layout-only;
          role=presentation keeps them out of the a11y tree so the listitems
          read as direct children of the list (valid ARIA with virtualization). */}
      <div
        role="presentation"
        style={{
          height: virtualizer.getTotalSize(),
          position: 'relative',
          width: '100%',
        }}
      >
        {virtualItems.map((vi) => {
          const row = rows[vi.index];
          if (!row) return null;
          return (
            <div
              key={vi.key}
              role="presentation"
              data-index={vi.index}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: vi.size,
                transform: `translateY(${vi.start}px)`,
                ...(gliding ? { transition: 'transform 220ms ease' } : null),
              }}
            >
              {row.kind === 'header' ? (
                <GroupHeader group={row.group} />
              ) : (
                <IssueRow
                  issue={row.issue}
                  isActive={row.issue.id === activeId}
                  isSelected={selectedIds.has(row.issue.id)}
                  isExiting={exitingIds.has(row.issue.id)}
                  density={density}
                  onClick={onRowClick}
                  onQuickSave={onQuickSave}
                  onQuickSnooze={onQuickSnooze}
                  onQuickArchive={onQuickArchive}
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
