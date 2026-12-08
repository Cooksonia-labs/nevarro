import { Link } from 'react-router-dom';
import { BookOpen } from '@nevarro/ui';
import type { IssueListItem } from '@nevarro/api-client';

export interface EndOfArticleProps {
  readMin: number;
  senderId: string;
  senderName: string;
  saved: boolean;
  next: IssueListItem | null;
  onSave: () => void;
  onShare: () => void;
}

export function EndOfArticle({
  readMin,
  senderId,
  senderName,
  saved,
  next,
  onSave,
  onShare,
}: EndOfArticleProps) {
  const nextHref = next ? `/issue/${next.id}` : `/inbox?sender=${encodeURIComponent(senderId)}`;
  const nextLabel = next ? `Next from ${senderName}` : `More from ${senderName}`;

  return (
    <section
      data-testid="end-of-article"
      className="mt-16 border-t border-neutral-200 pt-8"
      aria-labelledby="eoa-heading"
    >
      <p id="eoa-heading" className="text-sm text-muted">
        You read this in about <span className="font-medium text-neutral-700">{readMin} min</span>.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onSave}
          aria-pressed={saved}
          className={[
            'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs',
            saved
              ? 'border-neutral-900 bg-neutral-900 text-neutral-50'
              : 'border-neutral-300 text-neutral-700 hover:bg-neutral-100',
          ].join(' ')}
        >
          <BookOpen size={14} />
          {saved ? 'Saved' : 'Save'}
        </button>
        <button
          type="button"
          onClick={onShare}
          className="inline-flex items-center gap-1.5 rounded-full border border-neutral-300 px-3 py-1.5 text-xs text-neutral-700 hover:bg-neutral-100"
        >
          Share
        </button>
        <Link
          to={nextHref}
          className="inline-flex items-center gap-1.5 rounded-full border border-neutral-300 px-3 py-1.5 text-xs text-neutral-700 hover:bg-neutral-100"
        >
          {nextLabel} →
        </Link>
      </div>
      {next ? (
        <Link
          to={`/issue/${next.id}`}
          className="mt-6 block rounded-lg border border-neutral-200 p-4 text-sm hover:border-neutral-300 hover:bg-neutral-100"
        >
          <p className="text-[11px] uppercase tracking-[0.14em] text-muted">Up next</p>
          <p className="mt-1 line-clamp-2 font-medium text-neutral-900">{next.subject}</p>
          <p className="mt-0.5 text-xs text-muted">
            {new Date(next.receivedAt).toLocaleDateString(undefined, {
              month: 'short',
              day: 'numeric',
              year: 'numeric',
            })}
          </p>
        </Link>
      ) : null}
    </section>
  );
}
