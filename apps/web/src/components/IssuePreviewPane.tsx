import { Link } from 'react-router-dom';
import { Archive, BookOpen, Clock, X } from '@nevarro/ui';
import type { IssueListItem } from '@nevarro/api-client';
import { useIssueBody } from '../lib/reader/body-query';
import { ListenButton } from './issue/ListenButton';
import { READER_LISTEN_ENABLED } from '../lib/reader/listen-flag';
import { IssueBody } from './IssueBody';

export interface IssuePreviewPaneProps {
  issue: IssueListItem | null;
  onClose: () => void;
  onSave: () => void;
  onSnooze: () => void;
  onArchive: () => void;
  onUnsubscribe: () => void;
  /** Filter the inbox to just this issue's sender ("from this sender"). */
  onFilterSender?: () => void;
}

export function IssuePreviewPane({
  issue,
  onClose,
  onSave,
  onSnooze,
  onArchive,
  onUnsubscribe,
  onFilterSender,
}: IssuePreviewPaneProps) {
  if (!issue) {
    return (
      <aside
        aria-label="Issue preview"
        className="hidden h-full flex-1 items-center justify-center border-l border-[color:var(--n-200)] text-sm text-muted md:flex"
      >
        Select an issue to preview.
      </aside>
    );
  }

  return (
    <aside
      aria-label="Issue preview"
      data-testid="issue-preview"
      className="fixed inset-0 z-30 flex flex-col bg-[color:var(--n-50)] md:static md:flex-1 md:border-l md:border-[color:var(--n-200)]"
    >
      <div className="flex items-center justify-between border-b border-[color:var(--n-200)] px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {issue.kind === 'web_clip' ? (
              <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-medium text-sky-900 dark:bg-sky-900 dark:text-sky-100">
                Web clip
              </span>
            ) : null}
            <h2 className="truncate text-base font-semibold">{issue.subject}</h2>
          </div>
          <p className="truncate text-xs text-muted">
            {issue.kind === 'web_clip' && issue.sourceUrl ? (
              <a
                href={issue.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="underline hover:text-[color:var(--n-900)]"
              >
                {new URL(issue.sourceUrl).hostname}
              </a>
            ) : onFilterSender ? (
              <button
                type="button"
                onClick={onFilterSender}
                data-testid="preview-filter-sender"
                title={`Show all from ${issue.sender.fromName}`}
                className="underline decoration-dotted hover:text-[color:var(--n-900)]"
              >
                {issue.sender.fromName}
              </button>
            ) : (
              <>
                {issue.sender.fromName} &lt;{issue.sender.fromEmail}&gt;
              </>
            )}{' '}
            · {new Date(issue.receivedAt).toLocaleString()}
            {issue.author ? ` · ${issue.author}` : ''}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Link
            to={`/issue/${issue.id}`}
            data-testid="preview-open-reader"
            className="rounded-md px-2 py-1 text-xs font-medium text-[color:var(--accent)] transition-colors hover:bg-[color:var(--n-100)]"
          >
            Open ↗
          </Link>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close preview"
            className="rounded p-1 text-muted transition-colors hover:bg-[color:var(--n-100)]"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1 border-b border-[color:var(--n-200)] px-4 py-2">
        <PreviewAction icon={<BookOpen size={14} />} label="Save (s)" onClick={onSave} />
        <PreviewAction icon={<Clock size={14} />} label="Snooze (z)" onClick={onSnooze} />
        <PreviewAction icon={<Archive size={14} />} label="Archive (e)" onClick={onArchive} />
        <PreviewAction icon={<X size={14} />} label="Unsubscribe (u)" onClick={onUnsubscribe} />
      </div>

      {/* The whole strip goes, not just the button — hiding the control alone
          would leave an empty bordered bar above the body. */}
      {READER_LISTEN_ENABLED ? (
        <div className="border-b border-[color:var(--n-200)] px-4 py-2">
          <ListenButton issueId={issue.id} />
        </div>
      ) : null}
      <PreviewBody issueId={issue.id} snippet={issue.snippet} />
    </aside>
  );
}

/**
 * The full newsletter body, fetched on demand for the selected issue and shown
 * in a sandboxed iframe (its inline styles/fixed-width tables stay isolated
 * from the inbox layout). Falls back to the stored snippet while loading or if
 * the body can't be fetched.
 */
function PreviewBody({ issueId, snippet }: { issueId: string; snippet: string | null }) {
  const body = useIssueBody(issueId);

  if (body.data) {
    return (
      <div className="min-h-0 flex-1">
        <IssueBody html={body.data} title="Issue preview" className="h-full w-full" />
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-auto px-4 py-6 text-sm leading-6 text-[color:var(--n-700)]">
      {snippet ? <p>{snippet}</p> : null}
      <p className="mt-4 text-muted">
        {body.isError
          ? 'Couldn’t load the full issue here — open it in the reader.'
          : 'Loading the full issue…'}
      </p>
    </div>
  );
}

function PreviewAction({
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
      aria-label={label}
      className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-[color:var(--n-700)] transition-colors hover:bg-[color:var(--n-100)]"
    >
      {icon} {label}
    </button>
  );
}
