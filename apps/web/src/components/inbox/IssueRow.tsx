import { memo, type MouseEvent } from 'react';
import { Numeric } from '@nevarro/ui';
import type { IssueListItem } from '@nevarro/api-client';
import { DENSITY_HEIGHT_PX, type InboxDensity } from '../../lib/inbox/density';
import { NewsletterLogo } from './NewsletterLogo';
import { QuickActions } from './QuickActions';

export interface IssueRowProps {
  issue: IssueListItem;
  isActive: boolean;
  isSelected: boolean;
  /** Mid-archive: the row is sliding off before the list closes the gap. */
  isExiting?: boolean;
  density: InboxDensity;
  onClick: (issueId: string, event: MouseEvent) => void;
  onQuickSave: (issueId: string) => void;
  onQuickSnooze: (issueId: string) => void;
  onQuickArchive: (issueId: string) => void;
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const day = 1000 * 60 * 60 * 24;
  if (diffMs < day && d.getDate() === now.getDate()) {
    return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  }
  if (diffMs < 7 * day) {
    return d.toLocaleDateString(undefined, { weekday: 'short' });
  }
  if (d.getFullYear() === now.getFullYear()) {
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }
  return d.toLocaleDateString(undefined, { year: '2-digit', month: 'short', day: 'numeric' });
}

export const IssueRow = memo(function IssueRow({
  issue,
  isActive,
  isSelected,
  isExiting,
  density,
  onClick,
  onQuickSave,
  onQuickSnooze,
  onQuickArchive,
}: IssueRowProps) {
  const unread = issue.state === 'unread';
  const height = DENSITY_HEIGHT_PX[density];
  const avatarSize = density === 'compact' ? 0 : density === 'cozy' ? 28 : 36;

  return (
    <div
      role="listitem"
      style={{ height }}
      className={[
        'group relative flex cursor-pointer items-center border-b border-[color:var(--n-200)] transition-colors',
        isExiting ? 'pointer-events-none animate-row-exit' : '',
        isActive
          ? 'bg-[color:var(--n-150)]'
          : isSelected
            ? 'bg-[color:var(--n-150)]'
            : 'hover:bg-[color:var(--n-100)]',
      ].join(' ')}
    >
      {unread ? (
        <span
          aria-hidden
          data-testid="unread-bar"
          className="absolute left-0 top-1/2 h-[60%] w-[3px] -translate-y-1/2 rounded-r-sm"
          style={{ background: 'var(--accent)' }}
        />
      ) : null}

      {/* The whole row is one real link: keyboard-focusable, Enter opens it,
          cmd/ctrl/middle-click open /issue/:id in a new tab natively. Plain
          left-clicks are intercepted upstream (preventDefault) to keep the
          preview-pane flow. Quick actions stay siblings — buttons must not
          nest inside an anchor. */}
      <a
        href={`/issue/${issue.id}`}
        aria-current={isActive ? 'true' : undefined}
        data-selected={isSelected ? 'true' : 'false'}
        data-testid={`issue-row-${issue.id}`}
        data-issue-id={issue.id}
        data-active={isActive ? 'true' : 'false'}
        data-unread={unread ? 'true' : 'false'}
        data-density={density}
        data-exiting={isExiting ? 'true' : 'false'}
        onClick={(e) => onClick(issue.id, e)}
        className="flex h-full min-w-0 flex-1 items-center gap-3 pl-4 pr-3 no-underline text-inherit focus-visible:[outline-offset:-2px]"
      >
        {avatarSize > 0 ? (
          <NewsletterLogo
            domain={issue.sender.domain}
            name={issue.sender.fromName}
            seed={issue.sender.domain || issue.sender.fromEmail}
            size={avatarSize}
          />
        ) : null}

        {density === 'compact' ? (
          <CompactBody issue={issue} />
        ) : density === 'cozy' ? (
          <CozyBody issue={issue} formatTime={formatTime} unread={unread} />
        ) : (
          <ComfortableBody issue={issue} formatTime={formatTime} unread={unread} />
        )}

        <div className="flex shrink-0 items-center gap-1 group-hover:hidden">
          {issue.kind === 'web_clip' ? <Badge tone="sky">Web clip</Badge> : null}
          {issue.kind === 'shared' ? (
            <Badge tone="indigo">{issue.author ? `Shared by ${issue.author}` : 'Shared'}</Badge>
          ) : null}
          {issue.state === 'saved' ? <Badge tone="amber">saved</Badge> : null}
          {issue.state === 'snoozed' ? <Badge tone="purple">snoozed</Badge> : null}
          {issue.state === 'archived' ? <Badge tone="neutral">archived</Badge> : null}
          {issue.costCents && issue.costCents > 0 ? (
            <Badge tone="green">
              <Numeric>${(issue.costCents / 100).toFixed(0)}/mo</Numeric>
            </Badge>
          ) : null}
          {issue.costPerRead != null ? (
            <span
              className="rounded bg-[color:var(--spend)]/[0.1] px-1.5 py-0.5 text-[10px] font-medium text-[color:var(--spend)]"
              title="What each read of this paid newsletter costs you this month"
              data-testid="issue-cost-per-read"
            >
              <Numeric>${issue.costPerRead.toFixed(2)}/read</Numeric>
            </span>
          ) : null}
        </div>
      </a>
      <QuickActions
        className="mr-3"
        onSave={() => onQuickSave(issue.id)}
        onSnooze={() => onQuickSnooze(issue.id)}
        onArchive={() => onQuickArchive(issue.id)}
      />
    </div>
  );
});

function ComfortableBody({
  issue,
  formatTime,
  unread,
}: {
  issue: IssueListItem;
  formatTime: (iso: string) => string;
  unread: boolean;
}) {
  return (
    <div className="min-w-0 flex-1">
      <div className="flex items-baseline justify-between gap-3">
        <span
          className={
            'truncate text-sm ' +
            (unread ? 'font-semibold text-[color:var(--n-900)]' : 'text-[color:var(--n-700)]')
          }
        >
          {issue.sender.fromName}
        </span>
        <span className="shrink-0 text-xs text-muted" data-testid="issue-time">
          {formatTime(issue.receivedAt)}
        </span>
      </div>
      <p
        className={
          'truncate text-sm ' +
          (unread ? 'font-medium text-[color:var(--n-900)]' : 'text-[color:var(--n-700)]')
        }
      >
        {issue.subject}
      </p>
      {issue.snippet ? <p className="line-clamp-2 text-xs text-muted">{issue.snippet}</p> : null}
    </div>
  );
}

function CozyBody({
  issue,
  formatTime,
  unread,
}: {
  issue: IssueListItem;
  formatTime: (iso: string) => string;
  unread: boolean;
}) {
  return (
    <div className="min-w-0 flex-1">
      <div className="flex items-baseline justify-between gap-3">
        <span
          className={
            'truncate text-sm ' +
            (unread ? 'font-semibold text-[color:var(--n-900)]' : 'text-[color:var(--n-700)]')
          }
        >
          {issue.sender.fromName}
        </span>
        <span className="shrink-0 text-xs text-muted" data-testid="issue-time">
          {formatTime(issue.receivedAt)}
        </span>
      </div>
      <div className="flex items-baseline gap-2">
        <span
          className={
            'truncate text-sm ' +
            (unread ? 'font-medium text-[color:var(--n-900)]' : 'text-[color:var(--n-700)]')
          }
        >
          {issue.subject}
        </span>
        {issue.snippet ? (
          <span className="hidden truncate text-xs text-muted md:inline">— {issue.snippet}</span>
        ) : null}
      </div>
    </div>
  );
}

function CompactBody({ issue }: { issue: IssueListItem }) {
  return (
    <div className="flex min-w-0 flex-1 items-baseline gap-3 text-sm">
      <span className="w-32 shrink-0 truncate text-[color:var(--n-700)]">
        {issue.sender.fromName}
      </span>
      <span className="truncate text-[color:var(--n-900)]">{issue.subject}</span>
    </div>
  );
}

function Badge({
  children,
  tone,
}: {
  children: React.ReactNode;
  tone: 'amber' | 'purple' | 'neutral' | 'green' | 'sky' | 'indigo';
}) {
  const tones = {
    amber: 'bg-amber-100 text-amber-900 dark:bg-amber-900 dark:text-amber-100',
    purple: 'bg-purple-100 text-purple-900 dark:bg-purple-900 dark:text-purple-100',
    neutral: 'bg-[color:var(--n-200)] text-[color:var(--n-700)]',
    green: 'bg-green-100 text-green-900 dark:bg-green-900 dark:text-green-100',
    sky: 'bg-sky-100 text-sky-900 dark:bg-sky-900 dark:text-sky-100',
    indigo: 'bg-indigo-100 text-indigo-900 dark:bg-indigo-900 dark:text-indigo-100',
  } as const;
  return (
    <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${tones[tone]}`}>
      {children}
    </span>
  );
}
