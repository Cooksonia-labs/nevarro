import { useState } from 'react';
import { HomeIcons } from '@nevarro/ui';
import { useIssueSummary } from '@nevarro/hooks';
import type { InboxPickVerdict, InboxTopPick } from '@nevarro/api-client';
import { useToast } from '../../lib/toast';
import { summaryErrorMessage } from '../../lib/reader/summary-error';
import { READER_LISTEN_ENABLED } from '../../lib/reader/listen-flag';
import { SenderAvatar } from './SenderAvatar';

interface StartHereHeroProps {
  pick: InboxTopPick;
  onRead: (issueId: string) => void;
  onFeedback: (verdict: InboxPickVerdict) => void;
}

/**
 * "Start here" — the single best read to begin with. The top pick from the
 * taste model, with why it was chosen, plus Read / Listen and a quiet up/down
 * that trains the model and advances to the next pick.
 */
export function StartHereHero({ pick, onRead, onFeedback }: StartHereHeroProps) {
  return (
    <section className="mb-11">
      <div className="mb-4 flex items-center gap-2">
        <span className="inline-flex text-[color:var(--accent)]">
          <HomeIcons.Sparkles size={15} strokeWidth={1.8} />
        </span>
        <h2 className="text-[13px] font-bold uppercase tracking-wide text-[color:var(--text-muted)]">
          Start here
        </h2>
        <button
          type="button"
          onClick={() => onFeedback('dismiss')}
          className="ml-auto text-[12.5px] font-semibold text-[color:var(--accent)] hover:underline"
        >
          Not now
        </button>
      </div>

      <div className="overflow-hidden rounded-3xl border border-[color:var(--accent)]/25 bg-gradient-to-br from-[color:var(--accent)]/[0.10] via-[color:var(--n-100)] to-[color:var(--n-100)]">
        <div className="p-7 sm:p-8">
          <div className="mb-4 flex items-center gap-3 text-[13px] text-[color:var(--text-muted)]">
            <SenderAvatar
              id={pick.sender.id}
              name={pick.sender.fromName}
              domain={pick.sender.domain}
              size={30}
            />
            {pick.sender.fromName}
          </div>
          <button
            type="button"
            onClick={() => onRead(pick.issueId)}
            className="block max-w-[46rem] text-left font-serif text-[28px] font-semibold leading-tight tracking-tight text-[color:var(--n-900)] hover:underline"
          >
            {pick.subject}
          </button>
          <p className="mt-4 flex items-start gap-2 text-[13px] text-[color:var(--text-muted)]">
            <span className="mt-0.5 inline-flex flex-none text-[color:var(--accent)]">
              <HomeIcons.Sparkles size={15} strokeWidth={1.8} />
            </span>
            <span>
              <b className="font-semibold text-[color:var(--n-900)]">Picked for you</b> —{' '}
              {pick.reason}
            </span>
          </p>

          <div className="mt-6 flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => onRead(pick.issueId)}
              className="inline-flex items-center gap-2 rounded-xl bg-[color:var(--accent)] px-4 py-2.5 text-[13.5px] font-semibold text-[color:var(--n-50)] transition-opacity hover:opacity-90"
            >
              Read now
            </button>
            {READER_LISTEN_ENABLED ? <HeroListen issueId={pick.issueId} /> : null}
            <div className="ml-auto flex gap-1.5">
              <FeedbackButton label="More like this" onClick={() => onFeedback('up')}>
                <HomeIcons.ThumbsUp size={16} strokeWidth={1.7} />
              </FeedbackButton>
              <FeedbackButton label="Less like this" onClick={() => onFeedback('down')}>
                <HomeIcons.ThumbsDown size={16} strokeWidth={1.7} />
              </FeedbackButton>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function FeedbackButton({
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
      title={label}
      onClick={onClick}
      className="grid h-9 w-9 place-items-center rounded-xl border border-[color:var(--n-300)] bg-[color:var(--n-100)] text-[color:var(--text-muted)] transition-colors hover:border-[color:var(--n-400)] hover:text-[color:var(--n-900)]"
    >
      {children}
    </button>
  );
}

/**
 * Compact "Listen" for the hero — fetches an AI summary and reads it aloud with
 * the browser's speech synthesis (the same zero-config path as the reader's
 * ListenButton), degrading to a toast when summaries or speech aren't available.
 */
function HeroListen({ issueId }: { issueId: string }) {
  const summarize = useIssueSummary();
  const { showToast } = useToast();
  const [speaking, setSpeaking] = useState(false);
  const supported = typeof window !== 'undefined' && 'speechSynthesis' in window;

  const speak = (text: string) => {
    if (!supported) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.onend = () => setSpeaking(false);
    u.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(u);
  };

  const onClick = async () => {
    if (!supported) {
      showToast({ variant: 'info', message: 'Listening isn’t supported in this browser.' });
      return;
    }
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    try {
      const res = await summarize.mutateAsync(issueId);
      speak(res.summary);
    } catch (err) {
      showToast({ variant: 'info', message: summaryErrorMessage(err) });
    }
  };

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={summarize.isPending}
      className="inline-flex items-center gap-2 rounded-xl border border-[color:var(--n-300)] bg-[color:var(--n-100)] px-4 py-2.5 text-[13.5px] font-semibold text-[color:var(--n-900)] transition-colors hover:border-[color:var(--n-400)] disabled:opacity-50"
    >
      <HomeIcons.Headphones size={15} strokeWidth={1.7} />
      {summarize.isPending ? 'Summarizing…' : speaking ? 'Stop' : 'Listen'}
    </button>
  );
}
