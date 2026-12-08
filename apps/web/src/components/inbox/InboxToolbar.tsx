import { Archive, BookOpen, Check, Clock, HomeIcons, Search, X } from '@nevarro/ui';
import type { IssueCounts, IssueFilter, IssueSort } from '@nevarro/api-client';

/**
 * The inbox tabs: every server-side issue filter, plus the web-only
 * "suggestions" surface (its own endpoint, not a `listIssues` filter — so it
 * stays out of the `IssueFilter` contract).
 */
export type InboxTab = IssueFilter | 'suggestions';

export interface InboxToolbarProps {
  filter: InboxTab;
  onFilterChange: (filter: InboxTab) => void;
  search: string;
  onSearchChange: (search: string) => void;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  selectedCount: number;
  onBulkSave: () => void;
  onBulkSnooze: () => void;
  onBulkArchive: () => void;
  onClearSelection: () => void;
  onShowHelp: () => void;
  /** Opens the "Add new" newsletter-discovery surface. */
  onAddNew: () => void;
  /** Manually refetch the inbox (issues + counts). */
  onRefresh: () => void;
  /** True while a manual refresh is in flight — spins the refresh glyph. */
  refreshing?: boolean;
  /** Per-folder counts for the tab badges (optional until loaded). */
  counts?: IssueCounts | undefined;
  /** Mark every unread inbox issue read (shown on the inbox tab when unread). */
  onMarkAllRead?: () => void;
  markAllPending?: boolean;
  /** Select every visible issue (bulk bar). */
  onSelectAll?: () => void;
  /** Distinct newsletter categories the user is subscribed to (for the dropdown). */
  categories?: string[];
  /** Active category facet (undefined = all). */
  category?: string | undefined;
  onCategoryChange?: (category: string | undefined) => void;
  /** Sort order for the list. */
  sort?: IssueSort;
  onSortChange?: (sort: IssueSort) => void;
  /** Open the Newsletters (subscriptions) surface. */
  onOpenNewsletters?: () => void;
  /** When filtering to one sender, its name + a way to clear it. */
  senderFilterName?: string | null;
  onClearSenderFilter?: () => void;
  /** Opens the product-feedback dialog (send a suggestion to the team). */
  onOpenFeedback?: () => void;
}

// "Suggestions" carries a decorative aria-hidden Sparkles mark so it reads as
// special. It comes from the wider `HomeIcons` set rather than the curated 10
// inbox icons, so it costs no core slot. Placed right after Inbox — noticeable,
// not loud.
const FILTERS: { value: InboxTab; label: string; sparkle?: boolean }[] = [
  { value: 'inbox', label: 'Inbox' },
  { value: 'suggestions', label: 'Suggestions', sparkle: true },
  { value: 'unread', label: 'Unread' },
  { value: 'today', label: 'Today' },
  { value: 'saved', label: 'Saved' },
  { value: 'snoozed', label: 'Snoozed' },
  { value: 'archived', label: 'Archived' },
  { value: 'all', label: 'All' },
];

/** Count for a given tab, or undefined when counts haven't loaded. "today" is
 *  date-derived and "suggestions" is intentionally badge-free (a count reads as
 *  a to-do; the sparkle mark carries the emphasis), so neither shows a number. */
function tabCount(counts: IssueCounts | undefined, value: InboxTab): number | undefined {
  if (!counts || value === 'today' || value === 'suggestions') return undefined;
  return counts[value];
}

// One token-driven style for every secondary control (search-row icon buttons,
// category select, sort, mark-all-read) so the toolbar reads as one set and
// adapts to dark mode — no fixed `neutral-*` colors.
const SECONDARY_BTN =
  'inline-flex shrink-0 items-center gap-1 rounded-md border border-[color:var(--n-300)] ' +
  'px-2.5 py-1.5 text-xs font-medium text-[color:var(--n-700)] ' +
  'hover:bg-[color:var(--n-100)] disabled:opacity-50';

export function InboxToolbar(props: InboxToolbarProps) {
  if (props.selectedCount > 0) {
    return <BulkActionsToolbar {...props} />;
  }
  return <NormalToolbar {...props} />;
}

function NormalToolbar({
  filter,
  onFilterChange,
  search,
  onSearchChange,
  searchInputRef,
  onShowHelp,
  onAddNew,
  onRefresh,
  refreshing,
  counts,
  onMarkAllRead,
  markAllPending,
  categories,
  category,
  onCategoryChange,
  sort,
  onSortChange,
  onOpenNewsletters,
  senderFilterName,
  onClearSenderFilter,
  onOpenFeedback,
}: InboxToolbarProps) {
  return (
    <div className="flex flex-col gap-2.5 border-b border-[color:var(--n-200)] px-4 py-3">
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search
            size={14}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[color:var(--text-muted)]"
          />
          <input
            ref={searchInputRef}
            type="search"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search issues (press / to focus)"
            aria-label="Search issues"
            className="w-full rounded-md border border-[color:var(--n-300)] bg-[color:var(--n-50)] py-1.5 pl-8 pr-3 text-sm text-[color:var(--n-900)] placeholder:text-[color:var(--text-muted)] focus:border-[color:var(--accent)] focus:outline-none"
          />
        </div>
        {onOpenNewsletters ? (
          <button
            type="button"
            onClick={onOpenNewsletters}
            data-testid="open-newsletters"
            title="Your newsletters"
            className={SECONDARY_BTN + ' whitespace-nowrap'}
          >
            Newsletters
          </button>
        ) : null}
        <button
          type="button"
          onClick={onAddNew}
          data-testid="inbox-add-new"
          className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-[color:var(--accent)] px-5 py-1.5 text-sm font-semibold text-[color:var(--n-50)] shadow-sm transition-opacity hover:opacity-90"
        >
          <span aria-hidden className="text-base leading-none">
            +
          </span>
          Add new
        </button>
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          aria-label="Refresh inbox"
          title="Refresh inbox"
          data-testid="inbox-refresh"
          className={SECONDARY_BTN + ' leading-none'}
        >
          <span
            aria-hidden
            className={'inline-block text-sm ' + (refreshing ? 'motion-safe:animate-spin' : '')}
          >
            ↻
          </span>
        </button>
        <button
          type="button"
          onClick={onShowHelp}
          aria-label="Keyboard shortcuts"
          className={SECONDARY_BTN}
        >
          ?
        </button>
        {onOpenFeedback ? (
          <button
            type="button"
            onClick={onOpenFeedback}
            data-testid="open-feedback"
            title="Send feedback to the team"
            className={SECONDARY_BTN + ' whitespace-nowrap'}
          >
            Feedback
          </button>
        ) : null}
      </div>

      <div className="flex items-center gap-2">
        <div
          role="tablist"
          aria-label="Inbox filters"
          className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto rounded-xl bg-[color:var(--n-150)] p-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {FILTERS.map((f) => {
            const active = filter === f.value;
            const count = tabCount(counts, f.value);
            return (
              <button
                key={f.value}
                role="tab"
                aria-selected={active}
                type="button"
                onClick={() => onFilterChange(f.value)}
                className={
                  'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ' +
                  (active
                    ? // iOS segmented control: the selected segment is a raised,
                      // lighter chip (near-white in light mode, gray in dark) with
                      // a soft shadow — not a hard dark pill. Token-driven so it
                      // stays AA in both themes.
                      'bg-[color:var(--n-50)] text-[color:var(--n-900)] shadow-sm dark:bg-[color:var(--n-300)]'
                    : 'text-[color:var(--text-muted)] hover:text-[color:var(--n-900)]')
                }
              >
                {f.sparkle ? (
                  <HomeIcons.Sparkles
                    size={12}
                    aria-hidden
                    className="text-[color:var(--accent)]"
                  />
                ) : null}
                {f.label}
                {count != null && count > 0 ? (
                  <span
                    data-testid={`tab-count-${f.value}`}
                    className={
                      'rounded-full px-1.5 text-[10px] font-semibold leading-4 ' +
                      (active
                        ? 'bg-[color:var(--accent)] text-[color:var(--n-50)]'
                        : 'bg-[color:var(--n-200)] text-[color:var(--n-700)]')
                    }
                  >
                    {count > 999 ? '999+' : count}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {categories && categories.length > 0 && onCategoryChange ? (
            <select
              value={category ?? ''}
              onChange={(e) => onCategoryChange(e.target.value || undefined)}
              aria-label="Filter by category"
              data-testid="category-filter"
              className="shrink-0 rounded-md border border-[color:var(--n-300)] bg-[color:var(--n-50)] px-2 py-1.5 text-xs font-medium text-[color:var(--n-700)] hover:bg-[color:var(--n-100)] focus:border-[color:var(--accent)] focus:outline-none"
            >
              <option value="">All categories</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          ) : null}

          {onSortChange ? (
            <button
              type="button"
              onClick={() => onSortChange(sort === 'oldest' ? 'newest' : 'oldest')}
              data-testid="sort-toggle"
              aria-label={sort === 'oldest' ? 'Sorted oldest first' : 'Sorted newest first'}
              title={
                sort === 'oldest'
                  ? 'Oldest first — tap for newest'
                  : 'Newest first — tap for oldest'
              }
              className={SECONDARY_BTN}
            >
              <span aria-hidden>{sort === 'oldest' ? '↑' : '↓'}</span>
              {sort === 'oldest' ? 'Oldest' : 'Newest'}
            </button>
          ) : null}

          {filter === 'inbox' && onMarkAllRead && (counts?.unread ?? 0) > 0 ? (
            <button
              type="button"
              onClick={onMarkAllRead}
              disabled={markAllPending}
              data-testid="mark-all-read"
              className={SECONDARY_BTN}
            >
              <Check size={12} /> Mark all read
            </button>
          ) : null}
        </div>
      </div>

      {senderFilterName ? (
        <div className="flex items-center gap-2 text-xs" data-testid="sender-filter-chip">
          <span className="text-muted">Showing only</span>
          <span className="inline-flex items-center gap-1 rounded-full bg-[color:var(--n-100)] px-2 py-0.5 font-medium text-[color:var(--n-800)]">
            {senderFilterName}
            <button
              type="button"
              onClick={onClearSenderFilter}
              aria-label="Clear sender filter"
              className="text-[color:var(--text-muted)] hover:text-[color:var(--n-900)]"
            >
              <X size={12} />
            </button>
          </span>
        </div>
      ) : null}
    </div>
  );
}

function BulkActionsToolbar({
  selectedCount,
  onBulkSave,
  onBulkSnooze,
  onBulkArchive,
  onClearSelection,
  onSelectAll,
}: InboxToolbarProps) {
  return (
    <div
      data-testid="bulk-actions"
      role="toolbar"
      aria-label="Bulk actions"
      className="flex items-center gap-2 border-b border-[color:var(--n-200)] px-4 py-3"
      style={{ background: 'color-mix(in srgb, var(--accent) 8%, transparent)' }}
    >
      <button
        type="button"
        onClick={onClearSelection}
        aria-label="Clear selection (Esc)"
        title="Clear selection (Esc)"
        className="inline-flex h-7 w-7 items-center justify-center rounded text-[color:var(--n-700)] hover:bg-[color:var(--n-200)]"
      >
        <X size={14} />
      </button>
      <span className="text-sm font-medium text-[color:var(--n-900)]" aria-live="polite">
        {selectedCount} selected
      </span>
      {onSelectAll ? (
        <button
          type="button"
          onClick={onSelectAll}
          data-testid="select-all"
          className="rounded px-2 py-1 text-xs font-medium text-[color:var(--accent)] hover:bg-[color:var(--n-200)]"
        >
          Select all
        </button>
      ) : null}
      <div className="ml-auto flex items-center gap-1">
        <BulkButton onClick={onBulkSave} icon={<BookOpen size={14} />} label="Save" />
        <BulkButton onClick={onBulkSnooze} icon={<Clock size={14} />} label="Snooze" />
        <BulkButton onClick={onBulkArchive} icon={<Archive size={14} />} label="Archive" />
      </div>
    </div>
  );
}

function BulkButton({
  icon,
  label,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1.5 rounded-md border border-[color:var(--n-300)] px-2.5 py-1.5 text-xs font-medium text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]"
    >
      {icon} {label}
    </button>
  );
}
