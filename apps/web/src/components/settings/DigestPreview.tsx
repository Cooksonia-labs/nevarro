import { useEffect, useRef } from 'react';
import { useDigestPreview, useSavedDigestPreview } from '@nevarro/hooks';
import { ErrorState, LoadingState, Skeleton } from '@nevarro/ui';

/**
 * Which of the two digest emails to render.
 *
 * They are separate sends with separate builders, so this is a variant rather
 * than a flag on one preview: `daily` is "what arrived", `saved` is "what you
 * set aside". The chrome is identical, which is the whole reason they share a
 * component — only the query and the summary line differ.
 */
export type DigestPreviewVariant = 'daily' | 'saved';

export function DigestPreview({ variant = 'daily' }: { variant?: DigestPreviewVariant }) {
  const dailyQuery = useDigestPreview();
  const savedQuery = useSavedDigestPreview();
  const previewQuery = variant === 'saved' ? savedQuery : dailyQuery;

  const iframeRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    if (!previewQuery.data || !iframeRef.current) return;
    const doc = iframeRef.current.contentDocument;
    if (!doc) return;
    doc.open();
    doc.write(previewQuery.data.html);
    doc.close();
  }, [previewQuery.data]);

  const testId = variant === 'saved' ? 'saved-digest-preview' : 'digest-preview';
  const headingId = `${testId}-heading`;
  const title = variant === 'saved' ? 'Saved reads preview' : 'Digest preview';

  return (
    <section
      aria-labelledby={headingId}
      data-testid={testId}
      className="rounded-lg border border-neutral-200"
    >
      <header className="flex items-center justify-between border-b border-neutral-200 px-4 py-3">
        <h2 id={headingId} className="text-sm font-semibold">
          Preview
        </h2>
        {savedQuery.data && variant === 'saved' ? (
          <span className="text-xs text-muted">
            {savedQuery.data.props.windowLabel} · {savedQuery.data.props.issueCount} saved
          </span>
        ) : null}
        {dailyQuery.data && variant === 'daily' ? (
          <span className="text-xs text-muted">
            {dailyQuery.data.props.digestDate} · {dailyQuery.data.props.issueCount} of{' '}
            {dailyQuery.data.props.unreadCount} unread
          </span>
        ) : null}
      </header>
      <div className="h-[640px] bg-neutral-100 p-2">
        {previewQuery.isLoading ? (
          <LoadingState ariaLabel={`Rendering ${title.toLowerCase()}`} className="!p-2">
            {Array.from({ length: 12 }).map((_, i) => (
              <Skeleton key={i} height={12} width={`${95 - (i % 3) * 12}%`} />
            ))}
          </LoadingState>
        ) : previewQuery.isError ? (
          <ErrorState title="Couldn't load preview." />
        ) : (
          <iframe
            ref={iframeRef}
            title={title}
            data-testid={`${testId}-iframe`}
            sandbox=""
            className="h-full w-full rounded border border-neutral-200 bg-neutral-50"
          />
        )}
      </div>
    </section>
  );
}
