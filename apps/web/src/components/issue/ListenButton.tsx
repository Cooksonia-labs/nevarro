import { useEffect, useState } from 'react';
import { useIssueSummary } from '@nevarro/hooks';
import { HomeIcons } from '@nevarro/ui';
import { summaryErrorMessage } from '../../lib/reader/summary-error';

/**
 * "Listen" control for the inbox preview: fetches an AI summary of the issue and
 * reads it aloud with the browser's speech synthesis, so the only credential it
 * needs is the one behind `GET /issues/:id/summary`. Degrades to a message when
 * summaries aren't configured, when the configured credential is rejected, or
 * when speech synthesis is unavailable.
 *
 * Note this is **not** the reader's Listen — the reader overlay and `/issue/:id`
 * drive `useTTS()`, which reads the whole edition aloud and needs no server call
 * at all. This control is only mounted by `IssuePreviewPane`.
 *
 * `GET /issues/:id/audio` does synthesize server-side audio once `TTS_API_KEY` is
 * set, but **nothing calls it** — there is no client method or hook for it, so it
 * is unreachable from the app today. This comment used to describe it as an
 * available premium path, which sent readers looking for a feature that has
 * never had a caller. See `followups/gemini-tts-audio-route.md`.
 */
export function ListenButton({ issueId }: { issueId: string }) {
  const summarize = useIssueSummary();
  const [summary, setSummary] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const speechSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;

  // New issue → drop the old summary and stop any in-flight playback.
  useEffect(() => {
    setSummary(null);
    setError(null);
    setSpeaking(false);
    if (speechSupported) window.speechSynthesis.cancel();
  }, [issueId, speechSupported]);

  useEffect(
    () => () => {
      if (speechSupported) window.speechSynthesis.cancel();
    },
    [speechSupported],
  );

  const speak = (text: string) => {
    if (!speechSupported) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utterance);
  };

  const handleClick = async () => {
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    setError(null);
    if (summary) {
      speak(summary);
      return;
    }
    try {
      const res = await summarize.mutateAsync(issueId);
      setSummary(res.summary);
      speak(res.summary);
    } catch (err) {
      setError(summaryErrorMessage(err));
    }
  };

  const label = summarize.isPending ? 'Summarizing…' : speaking ? 'Stop' : 'Listen';

  return (
    <div className="mb-4">
      <button
        type="button"
        onClick={handleClick}
        disabled={summarize.isPending}
        data-testid="issue-listen"
        className="inline-flex items-center gap-1.5 rounded-md border border-[color:var(--n-300)] px-3 py-1.5 text-sm font-medium text-[color:var(--n-800)] hover:bg-[color:var(--n-100)] disabled:opacity-50"
      >
        <HomeIcons.Headphones size={15} aria-hidden="true" />
        {label}
        <span className="text-[color:var(--text-muted)]">· AI summary</span>
      </button>
      {summary ? (
        <p
          data-testid="issue-summary"
          className="mt-3 rounded-md bg-[color:var(--n-100)] px-3 py-3 text-prose-base leading-relaxed text-[color:var(--n-900)]"
        >
          {summary}
        </p>
      ) : null}
      {error ? <p className="mt-2 text-xs text-[color:var(--danger)]">{error}</p> : null}
    </div>
  );
}
