import { BookOpen, X } from '@nevarro/ui';
import { useTopPick, useTopPickFeedback } from '@nevarro/hooks';

/**
 * The inbox taste agent's "Top pick" — the one unread issue you're most likely
 * to want, surfaced above the list. Renders nothing on cold start / empty
 * inbox (the hook returns null). Up / down / dismiss teach the model and advance to
 * the next pick; Open routes to the reader.
 */
export function TopPickCard({ onOpen }: { onOpen: (issueId: string) => void }) {
  const pick = useTopPick();
  const feedback = useTopPickFeedback();

  const data = pick.data;
  if (!data || !data.sender) return null;

  const send = (verdict: 'up' | 'down' | 'dismiss') =>
    feedback.mutate({ issueId: data.issueId, verdict });

  return (
    <div
      data-testid="top-pick-card"
      className="border-b border-[color:var(--n-200)] border-l-[3px] border-l-[color:var(--accent)] bg-[color:var(--accent)]/[0.06] px-3 py-3"
    >
      <div className="mb-1 flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-[color:var(--accent)]">
          For you
        </span>
        <button
          type="button"
          aria-label="Dismiss this pick"
          onClick={() => send('dismiss')}
          className="rounded p-0.5 text-[color:var(--text-muted)] hover:text-[color:var(--n-900)]"
        >
          <X size={14} />
        </button>
      </div>

      <button type="button" onClick={() => onOpen(data.issueId)} className="block w-full text-left">
        <p className="line-clamp-2 text-sm font-semibold text-[color:var(--n-900)]">
          {data.subject}
        </p>
        <p className="mt-0.5 text-xs text-[color:var(--text-muted)]">
          {data.sender.fromName} &middot; {data.reason}
        </p>
      </button>

      <div className="mt-2 flex items-center gap-2">
        <button
          type="button"
          onClick={() => onOpen(data.issueId)}
          className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold text-[color:var(--n-50)]"
          style={{ background: 'var(--accent)' }}
        >
          <BookOpen size={14} /> Read
        </button>
        <button
          type="button"
          onClick={() => send('up')}
          className="rounded-md px-2 py-1 text-xs text-[color:var(--n-600)] hover:bg-[color:var(--n-100)] hover:text-[color:var(--n-900)]"
        >
          More like this
        </button>
        <button
          type="button"
          onClick={() => send('down')}
          className="rounded-md px-2 py-1 text-xs text-[color:var(--n-600)] hover:bg-[color:var(--n-100)] hover:text-[color:var(--n-900)]"
        >
          Not for me
        </button>
      </div>
    </div>
  );
}
