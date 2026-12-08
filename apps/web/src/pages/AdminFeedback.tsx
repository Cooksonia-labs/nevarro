import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAdminFeedback, useUpdateFeedback } from '@nevarro/hooks';
import type { FeedbackCategory, FeedbackItem, FeedbackStatus } from '@nevarro/api-client';
import { EmptyState, LoadingState, NoDataIllustration, Skeleton } from '@nevarro/ui';

const CATEGORY_LABEL: Record<FeedbackCategory, string> = {
  IDEA: 'Idea',
  BUG: 'Bug',
  OTHER: 'Other',
};

/** Private triage labels. The submitter has no tracker and never sees these. */
const STATUS_LABEL: Record<FeedbackStatus, string> = {
  RECEIVED: 'Received',
  PLANNED: 'Planned',
  SHIPPED: 'Shipped',
  DECLINED: 'Not planned',
};

const STATUSES = Object.keys(STATUS_LABEL) as FeedbackStatus[];

export function AdminFeedbackPage() {
  const feedbackQuery = useAdminFeedback();
  const update = useUpdateFeedback();
  const items = feedbackQuery.data ?? [];

  return (
    <main className="mx-auto max-w-3xl p-6">
      <header className="mb-6 flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">Product feedback</h1>
        <nav className="flex gap-4 text-sm text-muted">
          <Link to="/admin/editorial" className="hover:underline">
            Editorial picks →
          </Link>
          <Link to="/admin/newsletter-requests" className="hover:underline">
            Requests →
          </Link>
          <Link to="/admin/senders" className="hover:underline">
            Senders →
          </Link>
        </nav>
      </header>

      {feedbackQuery.isLoading ? (
        <LoadingState ariaLabel="Loading feedback">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} height={72} />
          ))}
        </LoadingState>
      ) : items.length === 0 ? (
        <EmptyState
          variant="terminal"
          illustration={<NoDataIllustration />}
          title="No feedback yet"
          description="Submissions from the in-app Feedback dialog will show up here."
        />
      ) : (
        <ul className="space-y-3" data-testid="admin-feedback-list">
          {items.map((item) => (
            <FeedbackRow
              key={item.id}
              item={item}
              pending={update.isPending}
              onToggle={() => update.mutate({ id: item.id, handled: !item.handled })}
              onStatus={(status) => update.mutate({ id: item.id, status })}
              onReply={(reply) => update.mutate({ id: item.id, reply })}
            />
          ))}
        </ul>
      )}
    </main>
  );
}

function FeedbackRow({
  item,
  onToggle,
  onStatus,
  onReply,
  pending,
}: {
  item: FeedbackItem;
  onToggle: () => void;
  onStatus: (status: FeedbackStatus) => void;
  onReply: (reply: string | null) => void;
  pending: boolean;
}) {
  const [reply, setReply] = useState(item.reply ?? '');
  const replyDirty = reply.trim() !== (item.reply ?? '');

  return (
    <li
      data-testid={`admin-feedback-${item.id}`}
      className={
        'rounded-lg border border-neutral-200 p-4 ' +
        (item.handled ? 'bg-neutral-100 opacity-70' : 'bg-neutral-50')
      }
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="rounded bg-[color:var(--accent)]/[0.12] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[color:var(--accent)]">
              {CATEGORY_LABEL[item.category]}
            </span>
            {item.handled ? (
              <span className="text-[10px] font-medium uppercase tracking-wide text-muted">
                Handled
              </span>
            ) : null}
          </div>
          <p className="mt-2 whitespace-pre-wrap text-sm text-neutral-800">{item.message}</p>
          <p className="mt-2 text-xs text-muted">
            {item.user.email} · {new Date(item.createdAt).toLocaleString()}
          </p>
        </div>
        <button
          type="button"
          disabled={pending}
          onClick={onToggle}
          data-testid={`admin-feedback-toggle-${item.id}`}
          className="shrink-0 rounded border border-neutral-200 px-2 py-1 text-xs hover:bg-neutral-100 disabled:opacity-50 dark:hover:bg-neutral-800"
        >
          {item.handled ? 'Reopen' : 'Mark handled'}
        </button>
      </div>

      {/* Triage state. Everything here is private — feedback is a one-way
          channel, so nothing on this page is published back to the submitter.
          To actually answer someone, reply to the forwarded email (its
          Reply-To is the submitter). */}
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-neutral-200 pt-3">
        <label className="text-xs text-muted" htmlFor={`status-${item.id}`}>
          Status
        </label>
        <select
          id={`status-${item.id}`}
          value={item.status}
          disabled={pending}
          onChange={(e) => onStatus(e.target.value as FeedbackStatus)}
          data-testid={`admin-feedback-status-${item.id}`}
          className="rounded border border-neutral-200 px-2 py-1 text-xs disabled:opacity-50"
        >
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
        {item.repliedAt ? (
          <span className="text-xs text-muted">
            noted {new Date(item.repliedAt).toLocaleDateString()}
          </span>
        ) : null}
      </div>

      <div className="mt-2 flex items-start gap-2">
        <textarea
          value={reply}
          rows={2}
          disabled={pending}
          placeholder="Private note (optional) — not shown to the submitter…"
          onChange={(e) => setReply(e.target.value)}
          data-testid={`admin-feedback-reply-${item.id}`}
          className="min-w-0 flex-1 resize-y rounded border border-neutral-200 px-2 py-1 text-xs disabled:opacity-50"
        />
        <button
          type="button"
          disabled={pending || !replyDirty}
          onClick={() => onReply(reply.trim() ? reply.trim() : null)}
          data-testid={`admin-feedback-reply-save-${item.id}`}
          className="shrink-0 rounded border border-neutral-200 px-2 py-1 text-xs hover:bg-neutral-100 disabled:opacity-50 dark:hover:bg-neutral-800"
        >
          Save note
        </button>
      </div>
    </li>
  );
}
