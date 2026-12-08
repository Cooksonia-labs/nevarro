import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ErrorState, LoadingState, Prose, Skeleton } from '@nevarro/ui';
import { useIssue, useIssueEvent } from '@nevarro/hooks';
import { useDocumentTitle } from '../lib/page-meta';
import { PrintFooter } from '../components/PrintFooter';
import { EndOfArticle } from '../components/issue/EndOfArticle';
import { FootnotePopover } from '../components/issue/FootnotePopover';
import { Lightbox } from '../components/issue/Lightbox';
import { ProgressDot } from '../components/issue/ProgressDot';
import { ReaderChrome } from '../components/issue/ReaderChrome';
import { ReadingRail } from '../components/issue/ReadingRail';
import { ShareDialog } from '../components/ShareDialog';
import { TypeControls } from '../components/issue/TypeControls';
import { useAsk } from '../components/ask/ask-context';
import { useIssueBody } from '../lib/reader/body-query';
import { useFootnotePopovers } from '../lib/reader/footnotes';
import { useImageEnhancer } from '../lib/reader/images';
import { useRelatedFromSender } from '../lib/reader/related';
import { PROSE_SIZE, WIDTH_PX, readerThemeAttr, useReaderPrefs } from '../lib/reader/prefs';
import { formatDuration, htmlToReadableText, useTTS } from '../lib/reader/tts-context';
import { READER_LISTEN_ENABLED } from '../lib/reader/listen-flag';

export function IssuePage() {
  const { openAsk } = useAsk();
  const params = useParams<{ id: string }>();
  const id = params.id ?? null;
  const navigate = useNavigate();
  const issueQuery = useIssue(id);
  useDocumentTitle(issueQuery.data?.subject ?? null);
  const bodyQuery = useIssueBody(id);
  const eventMutation = useIssueEvent({ filter: 'inbox' });
  const openedRef = useRef<string | null>(null);
  const { prefs, setWidth, setSize, setTheme } = useReaderPrefs();
  const [bodyEl, setBodyEl] = useState<HTMLDivElement | null>(null);
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null);
  const [shareOpen, setShareOpen] = useState(false);

  const enhancerOpts = useMemo(
    () => ({ onImageClick: (src: string, alt: string) => setLightbox({ src, alt }) }),
    [],
  );
  useImageEnhancer(bodyEl, enhancerOpts);
  const { popover, close: closePopover } = useFootnotePopovers(bodyEl);

  useEffect(() => {
    if (!id || openedRef.current === id) return;
    openedRef.current = id;
    eventMutation.mutate({ issueId: id, type: 'OPENED' });
  }, [id, eventMutation]);

  // Track time-on-issue and record a READ event with readingSeconds on exit
  // (mirrors the mobile reader) so duration-based stats get web reads too.
  const mutateRef = useRef(eventMutation.mutate);
  mutateRef.current = eventMutation.mutate;
  useEffect(() => {
    if (!id) return;
    const openedAt = Date.now();
    return () => {
      const elapsed = Math.round((Date.now() - openedAt) / 1000);
      mutateRef.current({ issueId: id, type: 'READ', readingSeconds: elapsed });
    };
  }, [id]);

  const tts = useTTS();
  const ttsDuration = useMemo(
    () =>
      bodyQuery.data
        ? Math.max(
            1,
            Math.round(
              htmlToReadableText(bodyQuery.data).split(/\s+/).filter(Boolean).length / 240,
            ),
          )
        : 0,
    [bodyQuery.data],
  );
  const isCurrentTrack = tts.current?.issueId === id;
  const handleListen = useCallback(() => {
    if (!bodyQuery.data || !issueQuery.data || !id) return;
    if (isCurrentTrack) {
      tts.toggle();
      return;
    }
    tts.start({
      issueId: id,
      title: issueQuery.data.subject,
      text: htmlToReadableText(bodyQuery.data),
    });
  }, [bodyQuery.data, issueQuery.data, id, isCurrentTrack, tts]);

  // Open the share dialog, which creates a public /s/:token link (view counts,
  // expiry, copy / native-share / send-to-friend). Sharing the private
  // /issue/:id URL directly is useless — that route is auth-gated.
  const handleShare = useCallback(() => setShareOpen(true), []);

  const senderIdForRelated = issueQuery.data?.sender.id ?? '';
  const nextIssue = useRelatedFromSender(senderIdForRelated, id ?? '', 1)[0] ?? null;

  if (!id) {
    return (
      <main className="mx-auto max-w-prose px-6 py-16 text-center text-muted">
        Missing issue id.
      </main>
    );
  }

  if (issueQuery.isLoading || bodyQuery.isLoading) {
    return (
      <main className="mx-auto max-w-prose px-6 py-12">
        <LoadingState ariaLabel="Loading issue">
          <Skeleton width="80%" height={24} />
          <Skeleton width="40%" height={12} />
          <div className="mt-4 flex flex-col gap-2">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} height={12} width={`${95 - (i % 4) * 8}%`} />
            ))}
          </div>
        </LoadingState>
      </main>
    );
  }

  if (issueQuery.isError || !issueQuery.data) {
    return (
      <main className="mx-auto max-w-prose px-6 py-16">
        <ErrorState
          title="Couldn't load this issue."
          cta={
            <button
              type="button"
              onClick={() => navigate(-1)}
              className="rounded border border-[color:var(--n-300)] bg-[color:var(--n-50)] px-3 py-1.5 text-sm font-medium text-[color:var(--n-900)] hover:bg-[color:var(--n-100)]"
            >
              Go back
            </button>
          }
        />
      </main>
    );
  }

  const issue = issueQuery.data;
  // The server's number, not a second estimate of it.
  //
  // This used to re-derive read time from the rendered HTML at 240 wpm while
  // the Home reader showed the stored `readTimeSeconds`, so the same edition
  // advertised two different lengths depending on which surface opened it. The
  // stored value is computed once at ingest from the text the sanitizer kept,
  // which is a better input than the post-sanitize DOM this had access to.
  //
  // Gated on `bodyState` as well as on the number being present. The number was
  // never the problem — for a feed excerpt it is a correct measurement of a body
  // that was never the article, so "1 min read" sat above two sentences. Only
  // FEED_FULL and HYDRATED may advertise a length.
  const readMin =
    (issue?.bodyState === 'FEED_FULL' || issue?.bodyState === 'HYDRATED') &&
    issue.readTimeSeconds &&
    issue.readTimeSeconds > 0
      ? Math.max(1, Math.round(issue.readTimeSeconds / 60))
      : null;
  const sender =
    issue.kind === 'web_clip' && issue.sourceUrl
      ? hostnameOf(issue.sourceUrl)
      : issue.sender.fromName;
  const received = new Date(issue.receivedAt).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });

  const themeAttr = readerThemeAttr(prefs.theme);
  const maxWidth = WIDTH_PX[prefs.width];

  return (
    <main
      data-testid="issue-page"
      data-reader-theme={themeAttr}
      style={{ background: 'var(--n-50)', color: 'var(--n-900)' }}
      className="min-h-screen transition-colors"
    >
      <ReaderChrome
        senderLabel={sender}
        rightSlot={
          <TypeControls
            width={prefs.width}
            size={prefs.size}
            theme={prefs.theme}
            onWidthChange={setWidth}
            onSizeChange={setSize}
            onThemeChange={setTheme}
          />
        }
      />
      <ShareDialog
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        issueId={issue.id}
        issueSubject={issue.subject}
        existingShare={issue.share}
      />
      <div className="mx-auto grid w-full gap-8 px-6 pt-24 pb-32 md:px-8 min-[1100px]:max-w-[1080px] min-[1100px]:grid-cols-[1fr_224px]">
        <article className="mx-auto w-full" style={{ maxWidth: `${maxWidth}px` }}>
          <header className="mb-10 border-b border-neutral-200 pb-8">
            <p className="text-xs uppercase tracking-[0.14em] text-muted">{sender}</p>
            <h1 className="mt-3 font-serif text-3xl font-semibold leading-tight md:text-4xl">
              {issue.subject}
            </h1>
            <p className="mt-4 text-xs text-muted">
              {received}
              {readMin ? ` · ${readMin} min read` : null}
              {issue.author ? ` · ${issue.author}` : null}
            </p>
            {issue.kind === 'shared' ? (
              <div
                data-testid="shared-note-card"
                className="mt-5 rounded-md border-l-2 border-[color:var(--accent)] bg-[color:var(--n-100)] px-4 py-3"
              >
                <p className="text-xs font-medium text-[color:var(--n-900)]">
                  {issue.author ? `${issue.author} shared this with you` : 'Shared with you'}
                </p>
                {issue.sharedNote ? (
                  <p className="mt-1 text-sm text-[color:var(--n-700)]">
                    &ldquo;{issue.sharedNote}&rdquo;
                  </p>
                ) : null}
              </div>
            ) : null}
          </header>

          {bodyQuery.isError ? (
            <div data-testid="issue-body-fallback" className="flex flex-col gap-2">
              {issue.snippet ? (
                <Prose size={PROSE_SIZE[prefs.size]}>
                  <p>
                    <em>{issue.snippet}</em>
                  </p>
                </Prose>
              ) : null}
              <ErrorState
                title="Couldn't load the body of this issue."
                description={
                  issue.snippet
                    ? 'Showing the preview instead — it may just be temporarily unavailable.'
                    : 'It may just be temporarily unavailable.'
                }
                cta={
                  <button
                    type="button"
                    onClick={() => void bodyQuery.refetch()}
                    disabled={bodyQuery.isFetching}
                    className="rounded border border-[color:var(--n-300)] bg-[color:var(--n-50)] px-3 py-1.5 text-sm font-medium text-[color:var(--n-900)] hover:bg-[color:var(--n-100)] disabled:opacity-60"
                  >
                    {bodyQuery.isFetching ? 'Retrying…' : 'Retry'}
                  </button>
                }
              />
            </div>
          ) : bodyQuery.data ? (
            <>
              <Prose size={PROSE_SIZE[prefs.size]}>
                <div ref={setBodyEl} dangerouslySetInnerHTML={{ __html: bodyQuery.data }} />
              </Prose>
              {/*
                Mirrors the Home reader overlay. Note this sits on the *success*
                branch, not beside the `ErrorState` above: an excerpt-only
                edition loaded fine, and conflating "this publication only
                syndicates links" with "we could not fetch your issue" is how a
                normal content shape starts reading as a bug.
              */}
              {issue.bodyState === 'EXCERPT_ONLY' && issue.sourceUrl ? (
                <a
                  data-testid="excerpt-only-cta"
                  href={issue.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-8 inline-flex items-center gap-1.5 rounded-xl border border-[color:var(--n-300)] px-4 py-2.5 text-sm font-semibold text-[color:var(--accent)] hover:border-[color:var(--accent)]"
                >
                  Read the full post at {hostnameOf(issue.sourceUrl)}
                </a>
              ) : null}
            </>
          ) : null}

          {bodyQuery.data ? (
            <EndOfArticle
              readMin={readMin ?? 0}
              senderId={issue.sender.id}
              senderName={sender}
              saved={issue.state === 'saved'}
              next={nextIssue}
              onSave={() => eventMutation.mutate({ issueId: issue.id, type: 'SAVED' })}
              onShare={handleShare}
            />
          ) : null}

          <PrintFooter />
        </article>

        <ReadingRail
          bodyContainer={bodyEl}
          senderId={issue.sender.id}
          currentIssueId={issue.id}
          actions={{
            state: issue.state,
            onSave: () => eventMutation.mutate({ issueId: issue.id, type: 'SAVED' }),
            onSnooze: () => eventMutation.mutate({ issueId: issue.id, type: 'SNOOZED' }),
            onArchive: () => eventMutation.mutate({ issueId: issue.id, type: 'ARCHIVED' }),
            onShare: handleShare,
            onAsk: () => openAsk({ mode: 'this_issue', issueId: issue.id }),
            // Listen is built and withdrawn — see `lib/reader/listen-flag.ts`.
            // The `useTTS` wiring above stays live so it is one constant away.
            listenSlot:
              READER_LISTEN_ENABLED && tts.isSupported ? (
                <button
                  type="button"
                  onClick={handleListen}
                  aria-pressed={isCurrentTrack && tts.playing}
                  className="inline-flex items-center gap-2 rounded px-2 py-1 text-left text-xs text-neutral-700 hover:bg-neutral-100"
                >
                  <span>
                    {isCurrentTrack && tts.playing
                      ? 'Pause'
                      : `Listen · ${formatDuration(ttsDuration * 60)}`}
                  </span>
                </button>
              ) : null,
          }}
        />
      </div>
      <ProgressDot />
      <Lightbox
        src={lightbox?.src ?? null}
        alt={lightbox?.alt ?? ''}
        onClose={() => setLightbox(null)}
      />
      <FootnotePopover popover={popover} onClose={closePopover} />
    </main>
  );
}

/**
 * `new URL()` throws on anything malformed, and this runs during render — so a
 * single bad stored `sourceUrl` took the whole reader down to the PageBoundary
 * error screen instead of showing the clip. The host is decorative; failing to
 * derive it should cost the label, not the page.
 */
function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}
