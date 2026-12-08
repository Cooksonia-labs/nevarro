import { Link } from 'react-router-dom';
import type { IssueFilter } from '@nevarro/api-client';

export interface EmptyFolderProps {
  filter: IssueFilter;
  search?: string;
}

const FOLDER_LABEL: Record<IssueFilter, string> = {
  inbox: 'Inbox',
  unread: 'Unread',
  today: 'Today',
  saved: 'Saved',
  snoozed: 'Snoozed',
  archived: 'Archive',
  all: 'All issues',
};

const FOLDER_BODY: Record<IssueFilter, string> = {
  inbox: 'You’re all caught up. Add a newsletter or pick something new to read.',
  unread: 'No unread issues — you’re at inbox zero.',
  today: 'Nothing new today yet. Check back later.',
  saved: 'Nothing here yet. Save an issue with the bookmark icon or the s key.',
  snoozed: 'Nothing snoozed. Press z on any row to snooze it.',
  archived: 'Your archive is empty.',
  all: 'No issues yet. Add a subscription to start receiving them here.',
};

export function EmptyFolder({ filter, search }: EmptyFolderProps) {
  if (search) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="text-sm font-medium text-[color:var(--n-700)]">No matches for “{search}”.</p>
        <p className="text-xs text-muted">Try a different word, or clear the search.</p>
      </div>
    );
  }

  return (
    <div
      data-testid="empty-folder"
      className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center"
    >
      <p className="text-[11px] uppercase tracking-[0.14em] text-muted">{FOLDER_LABEL[filter]}</p>
      <p className="max-w-sm text-sm text-[color:var(--text-muted)]">{FOLDER_BODY[filter]}</p>
      <Link
        to="/recommendations"
        className="inline-flex items-center gap-1.5 rounded-full border border-[color:var(--n-300)] px-3 py-1.5 text-xs text-[color:var(--n-700)] transition-colors hover:bg-[color:var(--n-100)]"
      >
        Browse subscriptions →
      </Link>
    </div>
  );
}
