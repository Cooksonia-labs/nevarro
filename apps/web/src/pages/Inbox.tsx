import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import {
  issueCountsQueryKey,
  issuesQueryKey,
  useAuth,
  useIssueCounts,
  useIssueEvent,
  useIssues,
  useMarkAllRead,
  useSubscriptions,
  useSuggestions,
  useTopPickFeedback,
  type IssueQueryFilters,
} from '@nevarro/hooks';
import type { IssueEventType, IssueFilter, IssueListItem, IssueSort } from '@nevarro/api-client';
import { EmptyInboxIllustration, EmptyState, LoadingState, Skeleton } from '@nevarro/ui';
import { useToast } from '../lib/toast';
import { shareIssue } from '../lib/reader/share';
import { hasSeenReferralPrompt, markReferralPromptSeen } from '../lib/referral-prompt';
import { triggerSaveDelight } from '../lib/delight/save-delight';
import { useMotionEnabled } from '../lib/delight/motion';
import { useUndoableArchive } from '../lib/inbox/use-undoable-archive';
import { MilestoneWatcher } from '../components/delight/MilestoneWatcher';
import { KonamiPanel } from '../components/delight/KonamiPanel';
import { InboxToolbar, type InboxTab } from '../components/inbox/InboxToolbar';
import { NewsletterDiscover } from '../components/inbox/NewsletterDiscover';
import { InboxList } from '../components/inbox/InboxList';
import { SuggestionsList } from '../components/inbox/SuggestionsList';
import { TopPickCard } from '../components/inbox/TopPickCard';
import { IssuePreviewPane } from '../components/IssuePreviewPane';
import { useInboxDensity } from '../lib/inbox/use-density';
import { useDebouncedValue } from '../lib/use-debounced-value';
import { InboxHelpDialog } from '../components/InboxHelpDialog';
import { InboxHeader } from '../components/inbox/InboxHeader';
import { UnsubscribeDialog } from '../components/UnsubscribeDialog';
import { FeedbackDialog } from '../components/FeedbackDialog';
import { BetaBanner } from '../components/BetaBanner';
import { useQueryClient } from '@tanstack/react-query';
import { useDocumentTitle } from '../lib/page-meta';

const EVENT_LABELS: Record<IssueEventType, { verb: string; undo: IssueEventType | null }> = {
  SAVED: { verb: 'save', undo: null },
  SNOOZED: { verb: 'snooze', undo: null },
  ARCHIVED: { verb: 'archive', undo: null },
  UNSUBSCRIBED: { verb: 'unsubscribe', undo: null },
  READ: { verb: 'mark as read', undo: null },
  OPENED: { verb: 'open', undo: null },
};

export function InboxPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const { showToast, dismissToast } = useToast();
  const queryClient = useQueryClient();
  const motionEnabled = useMotionEnabled();

  const [filter, setFilter] = useState<InboxTab>('inbox');
  const suggestionsActive = filter === 'suggestions';
  const [searchInput, setSearchInput] = useState('');
  const search = useDebouncedValue(searchInput, 200);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const { density } = useInboxDensity();

  const [senderFilter, setSenderFilter] = useState<{ id: string; name: string } | null>(null);
  const [category, setCategory] = useState<string | undefined>(undefined);
  const [sort, setSort] = useState<IssueSort>('newest');

  // Distinct categories the user is subscribed to — powers the category dropdown.
  const { data: subsData } = useSubscriptions();
  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const s of subsData?.subscriptions ?? []) if (s.category) set.add(s.category);
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [subsData]);
  // True first run: the account has no subscriptions at all (once they've loaded).
  const hasNoNewsletters = subsData !== undefined && subsData.subscriptions.length === 0;

  // "suggestions" is a web-only tab with its own endpoint, not a listIssues
  // filter — fall back to the inbox query underneath it so switching back is
  // instant and the shared list keeps warm.
  const issueFilter: IssueFilter = suggestionsActive ? 'inbox' : filter;
  const filters: IssueQueryFilters = useMemo(
    () => ({
      filter: issueFilter,
      sort,
      ...(search ? { search } : {}),
      ...(category ? { category } : {}),
      ...(senderFilter ? { senderId: senderFilter.id } : {}),
    }),
    [issueFilter, sort, search, category, senderFilter],
  );

  const issuesQuery = useIssues(filters);
  const eventMutation = useIssueEvent(filters);
  const { data: issueCounts } = useIssueCounts();
  const markAllRead = useMarkAllRead();
  const suggestionsQuery = useSuggestions();
  const suggestionFeedback = useTopPickFeedback();

  // Acting on a suggestion (open / save / snooze / archive / dismiss) hides it
  // locally right away; the server refetch confirms by dropping it from the
  // ranking. Mirrors the inbox's optimistic archive so the surface feels live.
  const [hiddenSuggestionIds, setHiddenSuggestionIds] = useState<Set<string>>(new Set());
  const hideSuggestion = useCallback(
    (id: string) => setHiddenSuggestionIds((prev) => new Set(prev).add(id)),
    [],
  );
  const suggestions = useMemo(
    () => (suggestionsQuery.data ?? []).filter((s) => !hiddenSuggestionIds.has(s.id)),
    [suggestionsQuery.data, hiddenSuggestionIds],
  );

  // Tab title carries the live unread count, email-client style.
  useDocumentTitle(
    issueCounts && issueCounts.unread > 0 ? `Inbox (${issueCounts.unread})` : 'Inbox',
  );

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
    if (!issuesQuery.data) return [];
    const all = issuesQuery.data.pages.flatMap((p) => p.items);
    return removedIds.size > 0 ? all.filter((i) => !removedIds.has(i.id)) : all;
  }, [issuesQuery.data, removedIds]);

  const [activeId, setActiveId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const lastClickedRef = useRef<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [discoverOpen, setDiscoverOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [unsubTarget, setUnsubTarget] = useState<{
    issueId: string;
    senderId: string;
    senderName: string;
  } | null>(null);

  useEffect(() => {
    if (issues.length === 0) {
      setActiveId(null);
      return;
    }
    if (!activeId || !issues.some((i) => i.id === activeId)) {
      setActiveId(issues[0]!.id);
    }
  }, [issues, activeId]);

  const activeIssue = useMemo(
    () => issues.find((i) => i.id === activeId) ?? null,
    [issues, activeId],
  );

  const handleEvent = useCallback(
    (issueId: string, type: IssueEventType, opts?: { bulk?: boolean }) => {
      const verb = EVENT_LABELS[type].verb;
      // The save moment (tock + once-a-day confetti) fires for single
      // saves only — a select-all-and-save shouldn't machine-gun it.
      if (type === 'SAVED' && !opts?.bulk) triggerSaveDelight();
      // One-time soft share nudge after the reader's first real open. Honest:
      // it invites a share, it doesn't promise a reward. localStorage-gated so
      // it never nags twice.
      if (type === 'OPENED' && !opts?.bulk && !hasSeenReferralPrompt()) {
        markReferralPromptSeen();
        showToast({
          variant: 'info',
          message: 'Enjoying Nevarro? Share it with a friend.',
          action: {
            label: 'Share',
            onClick: () => {
              void shareIssue({
                title: 'Nevarro — your newsletters, focused',
                url: window.location.origin,
              }).then((result) => {
                if (result === 'copied') {
                  showToast({ variant: 'success', message: 'Link copied to clipboard' });
                }
              });
            },
          },
        });
      }
      eventMutation.mutate(
        { issueId, type },
        {
          onError: () => {
            showToast({
              variant: 'error',
              message: `Couldn't ${verb}, retry?`,
              action: { label: 'Retry', onClick: () => handleEvent(issueId, type) },
            });
          },
        },
      );
    },
    [eventMutation, showToast],
  );

  const requestUnsubscribe = useCallback(
    (issueId: string) => {
      const issue = issues.find((i) => i.id === issueId);
      if (!issue) return;
      setUnsubTarget({
        issueId,
        senderId: issue.sender.id,
        senderName: issue.sender.fromName,
      });
    },
    [issues],
  );

  const handleBulkEvent = useCallback(
    (type: IssueEventType) => {
      const ids = Array.from(selectedIds);
      if (type === 'ARCHIVED') {
        archiveWithUndo(ids);
      } else {
        ids.forEach((id) => handleEvent(id, type, { bulk: true }));
      }
      setSelectedIds(new Set());
    },
    [selectedIds, handleEvent, archiveWithUndo],
  );

  const handleRowClick = useCallback(
    (issueId: string, event: MouseEvent) => {
      // Rows are real <a href="/issue/:id"> links. Cmd/ctrl-click falls
      // through to the browser's native open-in-new-tab (so no
      // preventDefault and no selection toggle); middle-click never reaches
      // this handler at all. Everything else stays in-app.
      if (event.metaKey || event.ctrlKey) {
        lastClickedRef.current = issueId;
        return;
      }
      event.preventDefault();
      if (event.shiftKey && lastClickedRef.current) {
        const from = issues.findIndex((i) => i.id === lastClickedRef.current);
        const to = issues.findIndex((i) => i.id === issueId);
        if (from >= 0 && to >= 0) {
          const [start, end] = from <= to ? [from, to] : [to, from];
          setSelectedIds((prev) => {
            const next = new Set(prev);
            for (let i = start; i <= end; i++) next.add(issues[i]!.id);
            return next;
          });
        }
      } else {
        setSelectedIds(new Set());
        setActiveId(issueId);
        setPreviewOpen(true);
        handleEvent(issueId, 'OPENED');
      }
      lastClickedRef.current = issueId;
    },
    [issues, handleEvent],
  );

  const openSuggestion = useCallback(
    (issueId: string) => {
      hideSuggestion(issueId);
      handleEvent(issueId, 'OPENED');
      navigate(`/issue/${issueId}`);
    },
    [hideSuggestion, handleEvent, navigate],
  );

  const suggestionAction = useCallback(
    (issueId: string, type: IssueEventType) => {
      hideSuggestion(issueId);
      handleEvent(issueId, type);
    },
    [hideSuggestion, handleEvent],
  );

  const dismissSuggestion = useCallback(
    (issueId: string) => {
      hideSuggestion(issueId);
      suggestionFeedback.mutate({ issueId, verdict: 'dismiss' });
    },
    [hideSuggestion, suggestionFeedback],
  );

  useEffect(() => {
    function isEditableTarget(target: EventTarget | null): boolean {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
    }

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        if (helpOpen) {
          setHelpOpen(false);
          e.preventDefault();
        } else if (selectedIds.size > 0) {
          setSelectedIds(new Set());
          e.preventDefault();
        } else if (previewOpen) {
          setPreviewOpen(false);
          e.preventDefault();
        }
        return;
      }
      if (e.key === '?' && !isEditableTarget(e.target)) {
        setHelpOpen(true);
        e.preventDefault();
        return;
      }
      if (e.key === '/' && !isEditableTarget(e.target)) {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        e.preventDefault();
        return;
      }
      if (isEditableTarget(e.target)) return;
      if (helpOpen) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // The suggestions tab has its own click-to-open rows, not the list's
      // j/k/e/s navigation (which drives the hidden inbox query underneath).
      if (suggestionsActive) return;
      if (issues.length === 0) return;
      const idx = activeId ? issues.findIndex((i) => i.id === activeId) : -1;
      switch (e.key) {
        case 'j': {
          const next = Math.min(issues.length - 1, idx + 1);
          setActiveId(issues[next]!.id);
          e.preventDefault();
          break;
        }
        case 'k': {
          const next = Math.max(0, idx - 1);
          setActiveId(issues[next]!.id);
          e.preventDefault();
          break;
        }
        case 'Enter': {
          // A keyboard-focused row anchor handles Enter natively (its click
          // runs handleRowClick); stealing it here would open the *active*
          // row instead of the *focused* one and fire OPENED twice.
          if (e.target instanceof HTMLElement && e.target.closest('a[data-issue-id]')) return;
          if (activeId) {
            setPreviewOpen(true);
            handleEvent(activeId, 'OPENED');
          }
          e.preventDefault();
          break;
        }
        case 'e': {
          if (activeId) archiveWithUndo([activeId]);
          e.preventDefault();
          break;
        }
        case 's': {
          if (activeId) handleEvent(activeId, 'SAVED');
          e.preventDefault();
          break;
        }
        case 'z': {
          if (activeId) handleEvent(activeId, 'SNOOZED');
          e.preventDefault();
          break;
        }
        case 'u': {
          if (activeId) requestUnsubscribe(activeId);
          e.preventDefault();
          break;
        }
        default:
          break;
      }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [
    issues,
    activeId,
    helpOpen,
    previewOpen,
    selectedIds,
    suggestionsActive,
    handleEvent,
    archiveWithUndo,
    requestUnsubscribe,
  ]);

  useEffect(() => {
    queryClient.invalidateQueries({ queryKey: issuesQueryKey(filters) });
  }, [filters, queryClient]);

  const handleLogout = useCallback(async () => {
    await logout();
    navigate('/login', { replace: true });
  }, [logout, navigate]);

  const handleRefresh = useCallback(() => {
    void issuesQuery.refetch();
    void queryClient.invalidateQueries({ queryKey: issueCountsQueryKey() });
  }, [issuesQuery, queryClient]);

  const hasMore = Boolean(issuesQuery.hasNextPage);
  const isLoadingMore = issuesQuery.isFetchingNextPage;
  const loadMore = useCallback(() => {
    if (!issuesQuery.isFetchingNextPage && issuesQuery.hasNextPage) {
      void issuesQuery.fetchNextPage();
    }
  }, [issuesQuery]);

  if (!user) return null;

  return (
    <div className="flex h-screen flex-col bg-[color:var(--n-50)] text-[color:var(--n-900)]">
      <BetaBanner onFeedback={() => setFeedbackOpen(true)} />
      <InboxHeader
        email={user.email}
        avatarUrl={user.avatarUrl}
        onLogout={handleLogout}
        onShowHelp={() => setHelpOpen(true)}
      />

      {/* Anchored to the content row rather than the viewport. This used to be
          `fixed ... top-14`, which hard-coded "one 56px header below the top of
          the screen" — correct only while the header was the first thing on the
          page. The beta banner sits above it, which would have left the overlay
          slicing through the header. `absolute inset-0` in a `relative` row is
          independent of whatever chrome ends up above it. */}
      <div className="relative flex min-h-0 flex-1">
        {discoverOpen ? (
          <div className="material-strong absolute inset-0 z-40">
            <NewsletterDiscover onClose={() => setDiscoverOpen(false)} />
          </div>
        ) : null}
        <section className="flex w-full min-w-0 flex-col md:max-w-md md:border-r md:border-[color:var(--n-300)]">
          <InboxToolbar
            filter={filter}
            onFilterChange={setFilter}
            search={searchInput}
            onSearchChange={setSearchInput}
            searchInputRef={searchInputRef}
            selectedCount={selectedIds.size}
            onBulkSave={() => handleBulkEvent('SAVED')}
            onBulkSnooze={() => handleBulkEvent('SNOOZED')}
            onBulkArchive={() => handleBulkEvent('ARCHIVED')}
            onClearSelection={() => setSelectedIds(new Set())}
            onShowHelp={() => setHelpOpen(true)}
            onAddNew={() => setDiscoverOpen(true)}
            onRefresh={handleRefresh}
            refreshing={issuesQuery.isRefetching}
            counts={issueCounts}
            onMarkAllRead={() => markAllRead.mutate()}
            markAllPending={markAllRead.isPending}
            onSelectAll={() => setSelectedIds(new Set(issues.map((i) => i.id)))}
            categories={categories}
            category={category}
            onCategoryChange={setCategory}
            sort={sort}
            onSortChange={setSort}
            onOpenNewsletters={() => navigate('/subscriptions')}
            onOpenFeedback={() => setFeedbackOpen(true)}
            senderFilterName={senderFilter?.name ?? null}
            onClearSenderFilter={() => setSenderFilter(null)}
          />
          {filter === 'inbox' && !search ? (
            <TopPickCard
              onOpen={(id) => {
                handleEvent(id, 'OPENED');
                navigate(`/issue/${id}`);
              }}
            />
          ) : null}
          <div className="min-h-0 flex-1" data-testid="inbox-list-container">
            {suggestionsActive ? (
              <SuggestionsList
                suggestions={suggestions}
                isLoading={suggestionsQuery.isLoading}
                motionEnabled={motionEnabled}
                onOpen={openSuggestion}
                onQuickSave={(id) => suggestionAction(id, 'SAVED')}
                onQuickSnooze={(id) => suggestionAction(id, 'SNOOZED')}
                onQuickArchive={(id) => suggestionAction(id, 'ARCHIVED')}
                onDismiss={dismissSuggestion}
              />
            ) : issuesQuery.isLoading ? (
              <LoadingState ariaLabel="Loading inbox" className="!p-2">
                {Array.from({ length: 12 }).map((_, i) => (
                  <div
                    key={i}
                    className="flex items-center gap-3 border-b border-[color:var(--n-200)] px-3 py-3"
                  >
                    <Skeleton
                      width={32}
                      height={32}
                      className="!rounded-full"
                      shimmer={motionEnabled}
                    />
                    <div className="flex flex-1 flex-col gap-1.5">
                      <Skeleton width="55%" height={12} shimmer={motionEnabled} />
                      <Skeleton width="85%" height={10} shimmer={motionEnabled} />
                    </div>
                  </div>
                ))}
              </LoadingState>
            ) : hasNoNewsletters ? (
              <div className="p-6">
                <EmptyState
                  variant="first-run"
                  illustration={<EmptyInboxIllustration />}
                  title="Your newsletter inbox is ready"
                  description="Add your first newsletter to get started. Search by topic, writer, or publication."
                  cta={
                    <Link
                      to="/recommendations"
                      className="inline-flex rounded-md bg-[color:var(--accent)] px-4 py-2 text-sm font-medium text-[color:var(--n-50)] hover:opacity-90"
                    >
                      Browse newsletters →
                    </Link>
                  }
                />
              </div>
            ) : (
              <InboxList
                issues={issues}
                filter={issueFilter}
                search={search}
                activeId={activeId}
                selectedIds={selectedIds}
                exitingIds={exitingIds}
                density={density}
                onRowClick={handleRowClick}
                onQuickSave={(id) => handleEvent(id, 'SAVED')}
                onQuickSnooze={(id) => handleEvent(id, 'SNOOZED')}
                onQuickArchive={(id) => archiveWithUndo([id])}
                onLoadMore={loadMore}
                hasMore={hasMore}
                isLoadingMore={isLoadingMore}
              />
            )}
          </div>
        </section>

        {previewOpen ||
        (typeof window !== 'undefined' && window.matchMedia?.('(min-width: 768px)').matches) ? (
          <IssuePreviewPane
            issue={activeIssue}
            onClose={() => setPreviewOpen(false)}
            onSave={() => activeIssue && handleEvent(activeIssue.id, 'SAVED')}
            onSnooze={() => activeIssue && handleEvent(activeIssue.id, 'SNOOZED')}
            onArchive={() => activeIssue && archiveWithUndo([activeIssue.id])}
            onUnsubscribe={() => activeIssue && requestUnsubscribe(activeIssue.id)}
            onFilterSender={() =>
              activeIssue &&
              setSenderFilter({ id: activeIssue.sender.id, name: activeIssue.sender.fromName })
            }
          />
        ) : null}
      </div>

      <MilestoneWatcher />
      <KonamiPanel />
      <InboxHelpDialog open={helpOpen} onClose={() => setHelpOpen(false)} />
      <FeedbackDialog open={feedbackOpen} onClose={() => setFeedbackOpen(false)} />
      <UnsubscribeDialog
        open={unsubTarget !== null}
        senderId={unsubTarget?.senderId ?? null}
        senderName={unsubTarget?.senderName}
        onUnsubscribe={() => {
          if (unsubTarget) handleEvent(unsubTarget.issueId, 'UNSUBSCRIBED');
        }}
        onClose={() => setUnsubTarget(null)}
      />
    </div>
  );
}

/**
 * `/inbox` route entry: send an issue deep link to the reader before the inbox
 * mounts.
 *
 * The extension's save toast and the daily digest both name a specific edition
 * in the query string, and the inbox has never read one. It also can't grow the
 * ability cheaply: `activeId` only selects a row inside the currently loaded
 * page of the currently selected filter, `IssuePreviewPane` renders an
 * `IssueListItem` rather than fetching one, and the effect that keeps `activeId`
 * valid resets it to `issues[0]` whenever the id isn't in the list — so wiring
 * the param into that state would silently open *the wrong issue*, which is
 * worse than a link that does nothing.
 *
 * `/issue/:id` is the route whose job this already is: the service worker's
 * notification click, the weekly saved-issues email, and every in-app open use
 * it. Redirecting also inherits the right failure — `getIssueDetail` 404s for an
 * unknown id *and* for a sender the reader doesn't subscribe to, so the reader
 * can't be used to probe which issue ids exist.
 *
 * `issueId` is the daily digest's older spelling. Accepted, never emitted — the
 * cost is one `??` and it rescues links from an extension build already
 * installed. `replace` keeps the dead URL out of history so Back doesn't bounce.
 */
export function deepLinkedIssueId(params: URLSearchParams): string | null {
  // `issueId` is the daily digest's older spelling. Accepted, never emitted —
  // the cost is one `??` and it rescues links from an extension build that is
  // already installed. Unrelated params (`?sender=`, `?gmail_import=`) must
  // fall through untouched; they have their own, separate handling.
  const raw = params.get('issue') ?? params.get('issueId');
  return raw && raw.trim() !== '' ? raw : null;
}

export function InboxRoute() {
  const [searchParams] = useSearchParams();
  const issueId = deepLinkedIssueId(searchParams);
  if (issueId) {
    return <Navigate to={`/issue/${encodeURIComponent(issueId)}`} replace />;
  }
  return <InboxPage />;
}
