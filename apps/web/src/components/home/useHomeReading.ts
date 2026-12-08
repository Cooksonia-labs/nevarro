import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  useIntelligenceFeed,
  useIssueEvent,
  useIssues,
  useMarkAllRead,
  useStats,
  useSubscriptions,
  useTopPick,
  useTopPickFeedback,
  type IssueQueryFilters,
} from '@nevarro/hooks';
import type { IssueEventType, IssueListItem, InboxPickVerdict } from '@nevarro/api-client';
import { useToast } from '../../lib/toast';
import { triggerSaveDelight } from '../../lib/delight/save-delight';
import { useUndoableArchive } from '../../lib/inbox/use-undoable-archive';
import { GROUP_LABEL, GROUP_ORDER, groupOf, type IssueGroup } from '../../lib/inbox/groups';
import { monthlySpendLabel, prunableCount } from './home-format';

/** The reading Home's default view: the inbox folder, newest first. */
const FILTERS: IssueQueryFilters = { filter: 'inbox', sort: 'newest' };

export interface HomeGroup {
  key: IssueGroup;
  label: string;
  items: IssueListItem[];
}

/**
 * Controller for the reading Home. Pulls the real hooks and carries the inbox's
 * behaviour — optimistic issue events, save delight, undoable archive, and
 * j/k/e/s/z keyboard control — scoped to the Home surface. Search, filters and
 * bulk selection stay with the classic inbox / other spaces; the reading Home
 * is deliberately the calm, curated view.
 */
export function useHomeReading({ onOpenReader }: { onOpenReader: (issueId: string) => void }) {
  const { showToast, dismissToast } = useToast();

  const topPick = useTopPick();
  const pickFeedback = useTopPickFeedback();
  const issuesQuery = useIssues(FILTERS);
  const eventMutation = useIssueEvent(FILTERS);
  const stats = useStats();
  const subs = useSubscriptions();
  const markAllRead = useMarkAllRead();

  const archiveOne = useCallback(
    (issueId: string) => eventMutation.mutateAsync({ issueId, type: 'ARCHIVED' }),
    [eventMutation],
  );
  const { exitingIds, removedIds, archiveWithUndo } = useUndoableArchive({
    archive: archiveOne,
    showToast,
    dismissToast,
  });

  const issues: IssueListItem[] = useMemo(() => {
    const all = issuesQuery.data?.pages.flatMap((p) => p.items) ?? [];
    const pickId = topPick.data?.issueId;
    const visible = pickId ? all.filter((i) => i.id !== pickId) : all;
    return removedIds.size > 0 ? visible.filter((i) => !removedIds.has(i.id)) : visible;
  }, [issuesQuery.data, topPick.data?.issueId, removedIds]);

  const queue = useMemo(() => issues.filter((i) => i.state === 'unread').slice(0, 8), [issues]);

  const groups: HomeGroup[] = useMemo(() => {
    const now = new Date();
    const byGroup = new Map<IssueGroup, IssueListItem[]>();
    for (const it of issues) {
      const g = groupOf(it.receivedAt, now);
      const bucket = byGroup.get(g) ?? [];
      bucket.push(it);
      byGroup.set(g, bucket);
    }
    return GROUP_ORDER.filter((g) => byGroup.has(g)).map((g) => ({
      key: g,
      label: GROUP_LABEL[g],
      items: byGroup.get(g)!,
    }));
  }, [issues]);

  const hasNoNewsletters = subs.data !== undefined && subs.data.subscriptions.length === 0;
  // `isSuccess`, not `!isLoading`: a failed query is also "not loading", and
  // reporting a fetch failure as an empty library is a claim about the user's
  // account rather than about the request. Nothing consumes this today — the
  // Home renders from `hasNoNewsletters` — so this is not a live bug, but a flag
  // that is wrong the moment someone wires it up is worse than one that is
  // right. `pages/Subscriptions.tsx` uses the same `isSuccess &&` shape.
  const isEmpty = issuesQuery.isSuccess && !topPick.data && issues.length === 0;

  // Just the count for the chip — the space itself does the real fetch. Asking
  // only for 8+ keeps this cheap and means the chip is either genuinely worth
  // acting on or absent.
  const highImportance = useIntelligenceFeed({ minImportance: 8, limit: 20 });

  const insights = useMemo(
    () => ({
      streakDays: stats.data?.reading.currentStreakDays ?? 0,
      spendLabel: stats.data ? monthlySpendLabel(stats.data.spend.totalMonthlyCostCents) : null,
      prunable: prunableCount(subs.data?.subscriptions ?? []),
      highImportance: highImportance.data?.items.length ?? 0,
    }),
    [stats.data, subs.data, highImportance.data],
  );

  // --- actions (mirror the inbox) ---
  const handleEvent = useCallback(
    (issueId: string, type: IssueEventType) => {
      if (type === 'SAVED') triggerSaveDelight();
      eventMutation.mutate(
        { issueId, type },
        {
          onError: () =>
            showToast({
              variant: 'error',
              message: `Couldn't ${type.toLowerCase()}, retry?`,
              action: { label: 'Retry', onClick: () => handleEvent(issueId, type) },
            }),
        },
      );
    },
    [eventMutation, showToast],
  );

  const openIssue = useCallback(
    (issueId: string) => {
      handleEvent(issueId, 'OPENED');
      onOpenReader(issueId);
    },
    [handleEvent, onOpenReader],
  );

  const save = useCallback((id: string) => handleEvent(id, 'SAVED'), [handleEvent]);
  const snooze = useCallback((id: string) => handleEvent(id, 'SNOOZED'), [handleEvent]);
  const archive = useCallback((id: string) => archiveWithUndo([id]), [archiveWithUndo]);
  const markAll = useCallback(() => markAllRead.mutate(), [markAllRead]);

  const sendPickFeedback = useCallback(
    (verdict: InboxPickVerdict) => {
      const id = topPick.data?.issueId;
      if (!id) return;
      pickFeedback.mutate({ issueId: id, verdict });
      showToast({
        variant: verdict === 'down' ? 'info' : 'success',
        message:
          verdict === 'up'
            ? 'More like this'
            : verdict === 'down'
              ? 'Noted — fewer like this'
              : 'Skipped for now',
      });
    },
    [pickFeedback, topPick.data?.issueId, showToast],
  );

  // --- keyboard: j/k move, Enter open, e archive, s save, z snooze ---
  const [activeId, setActiveId] = useState<string | null>(null);
  const activeIdRef = useRef<string | null>(null);
  activeIdRef.current = activeId;

  useEffect(() => {
    if (issues.length === 0) {
      if (activeIdRef.current !== null) setActiveId(null);
    } else if (!activeIdRef.current || !issues.some((i) => i.id === activeIdRef.current)) {
      setActiveId(issues[0]!.id);
    }
  }, [issues]);

  useEffect(() => {
    function isEditable(t: EventTarget | null): boolean {
      if (!(t instanceof HTMLElement)) return false;
      return (
        t.tagName === 'INPUT' ||
        t.tagName === 'TEXTAREA' ||
        t.tagName === 'SELECT' ||
        t.isContentEditable
      );
    }
    function onKey(e: KeyboardEvent) {
      if (isEditable(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (issues.length === 0) return;
      const cur = activeIdRef.current;
      const idx = cur ? issues.findIndex((i) => i.id === cur) : -1;
      switch (e.key) {
        case 'j':
          setActiveId(issues[Math.min(issues.length - 1, idx + 1)]!.id);
          e.preventDefault();
          break;
        case 'k':
          setActiveId(issues[Math.max(0, idx - 1)]!.id);
          e.preventDefault();
          break;
        case 'Enter':
          if (cur) openIssue(cur);
          e.preventDefault();
          break;
        case 'e':
          if (cur) archive(cur);
          e.preventDefault();
          break;
        case 's':
          if (cur) save(cur);
          e.preventDefault();
          break;
        case 'z':
          if (cur) snooze(cur);
          e.preventDefault();
          break;
        default:
          break;
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [issues, openIssue, archive, save, snooze]);

  return {
    pick: topPick.data ?? null,
    pickLoading: topPick.isLoading,
    queue,
    groups,
    listLoading: issuesQuery.isLoading,
    isEmpty,
    hasNoNewsletters,
    insights,
    markAllPending: markAllRead.isPending,
    activeId,
    exitingIds,
    setActiveId,
    openIssue,
    save,
    snooze,
    archive,
    markAll,
    sendPickFeedback,
  };
}
