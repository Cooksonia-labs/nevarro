import { type MouseEvent } from 'react';
import { EmptyState, HomeIcons, LoadingState, NoDataIllustration, Skeleton, X } from '@nevarro/ui';
import type { InboxSuggestion } from '@nevarro/api-client';
import { NewsletterLogo } from './NewsletterLogo';
import { QuickActions } from './QuickActions';

export interface SuggestionsListProps {
  suggestions: InboxSuggestion[];
  isLoading: boolean;
  motionEnabled: boolean;
  onOpen: (issueId: string) => void;
  onQuickSave: (issueId: string) => void;
  onQuickSnooze: (issueId: string) => void;
  onQuickArchive: (issueId: string) => void;
  /** "Not for me" — teaches the taste model and drops the row. */
  onDismiss: (issueId: string) => void;
}

/** Short, calm relative time. Suggestions are rank-ordered, so this is context,
 *  not the primary axis — keep it quiet. */
function formatWhen(iso: string): string {
  const then = new Date(iso);
  const now = new Date();
  const days = Math.floor((now.getTime() - then.getTime()) / (1000 * 60 * 60 * 24));
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days}d ago`;
  return then.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/**
 * The browsable "Suggestions" tab: unread issues the taste agent ranks highest,
 * each with a subtle "why". Reuses the inbox's avatar + quick-action primitives
 * so it reads as native to the inbox, just curated. Tap opens; hover reveals
 * save / snooze / archive plus a quiet dismiss.
 */
export function SuggestionsList({
  suggestions,
  isLoading,
  motionEnabled,
  onOpen,
  onQuickSave,
  onQuickSnooze,
  onQuickArchive,
  onDismiss,
}: SuggestionsListProps) {
  if (isLoading) {
    return (
      <LoadingState ariaLabel="Loading suggestions" className="!p-2">
        {Array.from({ length: 6 }).map((_, i) => (
          <div
            key={i}
            className="flex items-center gap-3 border-b border-[color:var(--n-200)] px-4 py-3"
          >
            <Skeleton width={36} height={36} className="!rounded-full" shimmer={motionEnabled} />
            <div className="flex flex-1 flex-col gap-1.5">
              <Skeleton width="45%" height={12} shimmer={motionEnabled} />
              <Skeleton width="80%" height={11} shimmer={motionEnabled} />
              <Skeleton width="30%" height={10} shimmer={motionEnabled} />
            </div>
          </div>
        ))}
      </LoadingState>
    );
  }

  if (suggestions.length === 0) {
    return (
      <EmptyState
        variant="first-run"
        illustration={<NoDataIllustration />}
        title="No suggestions yet"
        description="As you read, Nevarro learns your taste and lines up what to read next right here."
      />
    );
  }

  return (
    <div className="h-full overflow-y-auto" data-testid="suggestions-list">
      <p className="border-b border-[color:var(--n-200)] px-4 py-2 text-xs text-[color:var(--text-muted)]">
        Picked for you from the newsletters you actually read.
      </p>
      <div role="list">
        {suggestions.map((s) => (
          <SuggestionRow
            key={s.id}
            suggestion={s}
            onOpen={onOpen}
            onQuickSave={onQuickSave}
            onQuickSnooze={onQuickSnooze}
            onQuickArchive={onQuickArchive}
            onDismiss={onDismiss}
          />
        ))}
      </div>
    </div>
  );
}

function SuggestionRow({
  suggestion,
  onOpen,
  onQuickSave,
  onQuickSnooze,
  onQuickArchive,
  onDismiss,
}: {
  suggestion: InboxSuggestion;
  onOpen: (issueId: string) => void;
  onQuickSave: (issueId: string) => void;
  onQuickSnooze: (issueId: string) => void;
  onQuickArchive: (issueId: string) => void;
  onDismiss: (issueId: string) => void;
}) {
  // Match IssueRow's link semantics: cmd/ctrl/middle-click open the reader in a
  // new tab natively; a plain left-click stays in-app.
  function handleClick(e: MouseEvent) {
    if (e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    onOpen(suggestion.id);
  }

  return (
    <div
      role="listitem"
      className="group relative flex items-center border-b border-[color:var(--n-200)] transition-colors hover:bg-[color:var(--n-100)]"
    >
      <a
        href={`/issue/${suggestion.id}`}
        data-testid={`suggestion-row-${suggestion.id}`}
        data-issue-id={suggestion.id}
        onClick={handleClick}
        className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 pr-3 text-inherit no-underline focus-visible:[outline-offset:-2px]"
      >
        <NewsletterLogo
          domain={suggestion.sender.domain}
          name={suggestion.sender.fromName}
          seed={suggestion.sender.domain || suggestion.sender.fromEmail}
          size={36}
        />

        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-3">
            <span className="truncate text-sm font-semibold text-[color:var(--n-900)]">
              {suggestion.sender.fromName}
            </span>
            <span className="shrink-0 text-xs text-[color:var(--text-muted)]">
              {formatWhen(suggestion.receivedAt)}
            </span>
          </div>
          <p className="truncate text-sm font-medium text-[color:var(--n-900)]">
            {suggestion.subject}
          </p>
          {suggestion.reason ? (
            <p
              className="mt-0.5 truncate text-xs text-[color:var(--text-muted)]"
              data-testid="suggestion-reason"
            >
              <HomeIcons.Sparkles
                size={11}
                aria-hidden
                className="mr-1 inline align-[-1px] text-[color:var(--accent)]"
              />
              {suggestion.reason}
            </p>
          ) : null}
        </div>
      </a>

      <div className="mr-2 flex shrink-0 items-center gap-0.5">
        <QuickActions
          onSave={() => onQuickSave(suggestion.id)}
          onSnooze={() => onQuickSnooze(suggestion.id)}
          onArchive={() => onQuickArchive(suggestion.id)}
        />
        <button
          type="button"
          aria-label="Not for me"
          title="Not for me"
          data-testid="suggestion-dismiss"
          onClick={(e) => {
            e.stopPropagation();
            onDismiss(suggestion.id);
          }}
          className="inline-flex h-7 w-7 items-center justify-center rounded text-[color:var(--text-muted)] opacity-0 transition-opacity duration-150 hover:bg-[color:var(--n-200)] hover:text-[color:var(--n-900)] group-hover:opacity-100"
        >
          <X size={14} />
        </button>
      </div>
    </div>
  );
}
