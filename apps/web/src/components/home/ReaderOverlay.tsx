import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ErrorState, HomeIcons, LoadingState, Prose } from '@nevarro/ui';
import { summaryErrorMessage } from '../../lib/reader/summary-error';
import { useIssue, useIssueEvent, useIssueSummary } from '@nevarro/hooks';
import { useIssueBody } from '../../lib/reader/body-query';
import { PROSE_SIZE, WIDTH_PX, readerThemeAttr, useReaderPrefs } from '../../lib/reader/prefs';
import { formatDuration, htmlToReadableText, useTTS } from '../../lib/reader/tts-context';
import { READER_LISTEN_ENABLED } from '../../lib/reader/listen-flag';
import { ShareDialog } from '../ShareDialog';
import { triggerSaveDelight } from '../../lib/delight/save-delight';
import { useMotionEnabled } from '../../lib/delight/motion';
import { useToast } from '../../lib/toast';
import { RetryButton } from './RetryButton';
import { SenderAvatar } from './SenderAvatar';
import { issueLength, publisherHost } from './home-format';
import { useImageEnhancer } from '../../lib/reader/images';
import { Lightbox } from '../issue/Lightbox';

interface ReaderOverlayProps {
  issueId: string | null;
  onClose: () => void;
}

/**
 * Distraction-free reader overlay — slides up over the Home instead of a full
 * navigation, so opening a read feels instant. Reuses the `/issue/:id` reading
 * pipeline (sanitized body, reader prefs + themes, TTS, share). The standalone
 * `/issue/:id` page stays for deep links and share.
 *
 * Two floating tools ship today: Summarize (`GET /issues/:id/summary`, which
 * degrades to an honest "not configured yet" without an AI credential) and
 * Share. **Listen is built and withdrawn**, behind `READER_LISTEN_ENABLED` —
 * the `useTTS` wiring below stays live so the feature is one constant away from
 * returning. See `lib/reader/listen-flag.ts`.
 */
export function ReaderOverlay({ issueId, onClose }: ReaderOverlayProps) {
  if (!issueId) return null;
  return createPortal(<ReaderOverlayInner issueId={issueId} onClose={onClose} />, document.body);
}

function ReaderOverlayInner({ issueId, onClose }: { issueId: string; onClose: () => void }) {
  const issueQuery = useIssue(issueId);
  // The issue id, not `htmlUrl`. `useIssueBody` builds `/issues/:id/body` and
  // fetches it with credentials — the body is personalized per-user and served
  // by the API, never read from the signed object URL directly.
  const bodyQuery = useIssueBody(issueId);
  const { prefs, setSize, setWidth } = useReaderPrefs();
  const tts = useTTS();
  const motion = useMotionEnabled();
  const { showToast } = useToast();
  const saveEvent = useIssueEvent({ filter: 'inbox', sort: 'newest' });

  const summarize = useIssueSummary();
  const [summary, setSummary] = useState<string | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const [progress, setProgress] = useState(0);
  const [entered, setEntered] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  /**
   * The same node as `contentRef`, held in state so effects re-run when it
   * mounts. A ref alone does not: `useImageEnhancer` keyed on `contentRef.current`
   * would read null on the render that matters and never fire again.
   *
   * This surface had no image enhancement at all until now, while `/issue/:id`
   * had it — so the *primary* reading surface was the one without lazy-loading,
   * blur-up placeholders, the hero bleed, or a lightbox.
   */
  const [bodyEl, setBodyEl] = useState<HTMLDivElement | null>(null);
  const setBody = useCallback((el: HTMLDivElement | null) => {
    contentRef.current = el;
    setBodyEl(el);
  }, []);
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null);
  const enhancerOpts = useMemo(
    () => ({ onImageClick: (src: string, alt: string) => setLightbox({ src, alt }) }),
    [],
  );
  useImageEnhancer(bodyEl, enhancerOpts);

  // slide-up on mount (gated on motion) + lock the page behind the overlay
  useEffect(() => {
    const t = requestAnimationFrame(() => setEntered(true));
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      cancelAnimationFrame(t);
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  // Esc closes
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const issue = issueQuery.data;
  const body = bodyQuery.data;

  // Switching issues without closing the overlay must not leave the previous
  // edition's summary sitting above the new one.
  useEffect(() => {
    setSummary(null);
    setSummaryError(null);
  }, [issueId]);

  /**
   * "Summarize" used to be a toast reading "AI summaries are coming soon."
   * The endpoint it needed (`GET /issues/:id/summary`) has existed and been
   * wired to `useIssueSummary` for a while — only this button was never
   * connected, so the reader's most prominent AI affordance was a placeholder
   * while the same feature worked from `ListenButton`.
   *
   * It 503s until an AI credential is configured, which is said plainly rather
   * than folded into a generic failure — those are different problems and only
   * one of them is worth retrying. `summaryErrorMessage` owns that wording for
   * both summary surfaces, including the case where a credential exists and was
   * rejected, which is neither "not configured" nor worth retrying.
   */
  const onSummarize = async () => {
    if (summarize.isPending) return;
    setSummaryError(null);
    if (summary) return;
    try {
      const res = await summarize.mutateAsync(issueId);
      setSummary(res.summary);
    } catch (err) {
      setSummaryError(summaryErrorMessage(err));
    }
  };

  const onScroll = () => {
    const el = bodyRef.current;
    if (!el) return;
    const max = el.scrollHeight - el.clientHeight;
    setProgress(max > 0 ? Math.min(100, (el.scrollTop / max) * 100) : 0);
  };

  const listening = tts.current?.issueId === issueId && tts.playing;
  const onListen = () => {
    if (listening) {
      tts.stop();
      return;
    }
    if (!tts.isSupported) {
      showToast({ variant: 'info', message: 'Listening isn’t supported in this browser.' });
      return;
    }
    if (!issue || !body) return;
    tts.start({ issueId, title: issue.subject, text: htmlToReadableText(body) });
  };

  const onSave = () => {
    triggerSaveDelight();
    // The success toast has to wait for the mutation. Firing it alongside
    // `mutate` told the reader "Saved" while offline or on a 500, and nothing
    // was saved — a confirmation for something that did not happen is worse
    // than no confirmation. `useHomeReading` already attaches an error toast
    // with a Retry action for the same mutation; this matches it.
    saveEvent.mutate(
      { issueId, type: 'SAVED' },
      {
        onSuccess: () => showToast({ variant: 'success', message: 'Saved' }),
        onError: () =>
          showToast({
            variant: 'error',
            message: 'Couldn’t save that read.',
            action: { label: 'Retry', onClick: onSave },
          }),
      },
    );
  };

  const length = issue ? issueLength(issue) : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Reader"
      data-reader-theme={readerThemeAttr(prefs.theme)}
      className={[
        'fixed inset-0 z-[60] flex flex-col bg-[color:var(--n-50)] text-[color:var(--n-900)]',
        motion ? 'transition-[opacity,transform] duration-300 ease-out' : '',
        entered ? 'translate-y-0 opacity-100' : 'translate-y-3 opacity-0',
      ].join(' ')}
    >
      {/* top bar */}
      <div className="material relative flex items-center gap-3 border-b border-[color:var(--material-border)] px-4 py-3 sm:px-6">
        <button
          type="button"
          onClick={onClose}
          aria-label="Back to home"
          title="Back (Esc)"
          className="grid h-9 w-9 place-items-center rounded-xl border border-[color:var(--n-300)] text-[color:var(--text-muted)] transition-colors hover:text-[color:var(--n-900)]"
        >
          <HomeIcons.ArrowLeft size={18} strokeWidth={1.8} />
        </button>
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-[color:var(--text-muted)]">
          {issue?.sender.fromName ?? ''}
        </span>

        <div className="flex items-center gap-0.5 rounded-xl border border-[color:var(--n-300)] p-0.5">
          <SizeButton
            label="Smaller text"
            active={prefs.size === 'cozy'}
            onClick={() => setSize('cozy')}
            px={12}
          />
          <SizeButton
            label="Default text"
            active={prefs.size === 'default'}
            onClick={() => setSize('default')}
            px={14}
          />
          <SizeButton
            label="Larger text"
            active={prefs.size === 'large'}
            onClick={() => setSize('large')}
            px={16}
          />
        </div>
        <button
          type="button"
          onClick={() => setWidth(prefs.width === 'wide' ? 'medium' : 'wide')}
          aria-label="Toggle reading width"
          className="hidden h-9 w-9 place-items-center rounded-xl border border-[color:var(--n-300)] text-[color:var(--text-muted)] hover:text-[color:var(--n-900)] sm:grid"
        >
          <HomeIcons.ArrowLeftRight size={15} strokeWidth={1.7} />
        </button>
        <button
          type="button"
          onClick={onSave}
          aria-label="Save"
          className="grid h-9 w-9 place-items-center rounded-xl border border-[color:var(--n-300)] text-[color:var(--text-muted)] hover:text-[color:var(--n-900)]"
        >
          <HomeIcons.BookOpen size={16} strokeWidth={1.7} />
        </button>

        <span
          aria-hidden
          className="absolute inset-x-0 bottom-0 h-[2px] bg-[color:var(--accent)] transition-[width] duration-150"
          style={{ width: `${progress}%` }}
        />
      </div>

      {/* body */}
      <div ref={bodyRef} onScroll={onScroll} className="flex-1 overflow-y-auto">
        {issueQuery.isLoading ? (
          <div className="mx-auto max-w-[680px] px-6 py-16">
            <LoadingState ariaLabel="Loading read" />
          </div>
        ) : issueQuery.isError || !issue ? (
          <div className="mx-auto max-w-[680px] px-6 py-16">
            <ErrorState
              title="Couldn’t open this read"
              cta={<RetryButton onClick={() => issueQuery.refetch()} />}
            />
          </div>
        ) : (
          <article className="mx-auto px-6 pb-40 pt-12" style={{ maxWidth: WIDTH_PX[prefs.width] }}>
            <div className="mb-6 flex items-center gap-3 text-[13.5px] text-[color:var(--text-muted)]">
              <SenderAvatar
                id={issue.sender.id}
                name={issue.sender.fromName}
                domain={issue.sender.domain}
                size={36}
              />
              <div>
                <div className="font-semibold text-[color:var(--n-900)]">
                  {issue.sender.fromName}
                </div>
                {/* A read time only when we hold the article. For an excerpt
                    this falls through to the domain, which is honest about
                    what the reader is looking at. */}
                <div>{length?.kind === 'read' ? `${length.label} read` : issue.sender.domain}</div>
              </div>
            </div>
            <h1 className="mb-8 font-serif text-4xl font-semibold leading-tight tracking-tight text-[color:var(--n-900)]">
              {issue.subject}
            </h1>
            {summary ? (
              <aside
                data-testid="reader-summary"
                aria-label="AI summary"
                className="mb-8 rounded-xl border-l-2 border-[color:var(--accent)] bg-[color:var(--n-100)] px-4 py-3.5"
              >
                <div className="text-xs font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
                  Summary
                </div>
                {/* Sits between a text-4xl serif title and the Prose body, so at
                    14px in n-700 it read as a caption on the article rather than
                    as the thing the reader asked for. A reading step in
                    full-strength ink puts it in the same class as the body it
                    stands in for. */}
                <p className="mt-1.5 text-prose-base leading-relaxed text-[color:var(--n-900)]">
                  {summary}
                </p>
              </aside>
            ) : null}
            {summaryError ? (
              <p
                role="alert"
                data-testid="reader-summary-error"
                className="mb-8 text-sm text-[color:var(--text-muted)]"
              >
                {summaryError}
              </p>
            ) : null}
            {bodyQuery.isLoading ? (
              <LoadingState ariaLabel="Loading body" />
            ) : bodyQuery.isError || !body ? (
              <ErrorState
                title="Couldn’t load the body"
                cta={<RetryButton onClick={() => bodyQuery.refetch()} />}
              />
            ) : (
              <>
                <Prose size={PROSE_SIZE[prefs.size]}>
                  {/* body is DOMPurify-sanitized in useIssueBody. */}
                  <div ref={setBody} dangerouslySetInnerHTML={{ __html: body }} />
                </Prose>
                {/*
                  This publication's feed carries a headline and a link, and
                  fetching the post did not get us further (paywall, JS-only
                  page, or it genuinely only publishes links).

                  Deliberately NOT an `ErrorState`. Nothing failed from the
                  reader's point of view, and `IssuePage`'s error fallback has
                  to stay reserved for a real body-fetch failure or the two
                  become indistinguishable. What was actually wrong before was
                  silence: the excerpt ended and the page just stopped, with no
                  indication there was more anywhere.
                */}
                {issue?.bodyState === 'EXCERPT_ONLY' && issue.sourceUrl ? (
                  <a
                    href={issue.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-8 inline-flex items-center gap-1.5 rounded-xl border border-[color:var(--n-300)] px-4 py-2.5 text-[14px] font-semibold text-[color:var(--accent)] transition-colors hover:border-[color:var(--accent)]"
                  >
                    Read the full post at{' '}
                    {publisherHost(issue.sourceUrl, issue.sender.domain) ?? 'the publisher'}
                    <HomeIcons.ChevronRight size={15} strokeWidth={2} />
                  </a>
                ) : null}
              </>
            )}
          </article>
        )}
      </div>

      {lightbox ? (
        <Lightbox src={lightbox.src} alt={lightbox.alt} onClose={() => setLightbox(null)} />
      ) : null}

      {/* floating tools */}
      <div className="material-strong pointer-events-auto fixed bottom-6 left-1/2 flex -translate-x-1/2 gap-1 rounded-2xl border border-[color:var(--material-border)] p-1.5 shadow-lg">
        {READER_LISTEN_ENABLED ? (
          <Tool label={listening ? 'Stop' : 'Listen'} onClick={onListen}>
            <HomeIcons.Headphones size={16} strokeWidth={1.7} />
            {listening
              ? 'Stop'
              : tts.durationSeconds > 0 && tts.current?.issueId === issueId
                ? `Listen · ${formatDuration(tts.durationSeconds)}`
                : 'Listen'}
          </Tool>
        ) : null}
        <Tool label="Summarize" onClick={() => void onSummarize()}>
          <HomeIcons.Sparkles size={16} strokeWidth={1.7} />
          {summarize.isPending ? 'Summarizing…' : 'Summarize'}
        </Tool>
        <Tool label="Share" onClick={() => setShareOpen(true)}>
          <HomeIcons.Share2 size={16} strokeWidth={1.7} />
          Share
        </Tool>
      </div>

      {issue ? (
        <ShareDialog
          open={shareOpen}
          onClose={() => setShareOpen(false)}
          issueId={issueId}
          issueSubject={issue.subject}
          existingShare={issue.share}
        />
      ) : null}
    </div>
  );
}

function SizeButton({
  label,
  active,
  onClick,
  px,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  px: number;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      style={{ fontSize: px }}
      className={[
        'grid h-8 w-8 place-items-center rounded-lg font-semibold transition-colors',
        active
          ? 'bg-[color:var(--n-200)] text-[color:var(--n-900)]'
          : 'text-[color:var(--text-muted)] hover:text-[color:var(--n-900)]',
      ].join(' ')}
    >
      A
    </button>
  );
}

function Tool({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="inline-flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-[13px] font-semibold text-[color:var(--n-700)] transition-colors hover:bg-[color:var(--n-200)] hover:text-[color:var(--n-900)]"
    >
      {children}
    </button>
  );
}
