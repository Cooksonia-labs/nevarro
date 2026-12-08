import { X } from '@nevarro/ui';
import { getRouter } from '../../router';
import { formatDuration, useTTS } from '../../lib/reader/tts-context';

/**
 * The listen mini-player.
 *
 * `main.tsx` mounts this as a *sibling* of `<RouterProvider>` so playback
 * survives navigation — which also means it renders with **no router above
 * it**. It used to link to the issue with a react-router `<Link>`, and because
 * the player returns `null` until a track is playing, the mismatch stayed
 * invisible until the first press of Listen: `<Link>` read a null navigation
 * context and threw, and since this sits above every `PageBoundary` (those wrap
 * route elements only) the throw unmounted the whole app rather than one route.
 * Listen white-screened the reader from the day the player shipped.
 *
 * So navigation goes through `getRouter().navigate` — the same escape hatch
 * `AskCitations` uses, for the same reason, documented in `router.tsx`. Keep it
 * that way: any router *hook* or component used here reintroduces the crash.
 */
export function TTSMiniPlayer() {
  const tts = useTTS();
  const track = tts.current;
  if (!track) return null;

  const progress =
    tts.durationSeconds > 0 ? Math.min(1, tts.elapsedSeconds / tts.durationSeconds) : 0;

  return (
    <div
      data-testid="tts-mini-player"
      role="region"
      aria-label="Listening to issue"
      className="material fixed inset-x-0 bottom-0 z-40 border-t border-[color:var(--material-border)] print:hidden"
    >
      <div className="mx-auto flex max-w-[1080px] items-center gap-3 px-4 py-2 md:px-6">
        <button
          type="button"
          onClick={tts.toggle}
          aria-label={tts.playing ? 'Pause' : 'Resume'}
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-neutral-900 text-neutral-50 hover:bg-neutral-700"
        >
          {tts.playing ? (
            <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor">
              <rect x="2" y="2" width="3" height="10" />
              <rect x="9" y="2" width="3" height="10" />
            </svg>
          ) : (
            <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor">
              <path d="M3 2 L12 7 L3 12 Z" />
            </svg>
          )}
        </button>
        <button
          type="button"
          onClick={() => void getRouter().navigate(`/issue/${track.issueId}`)}
          className="min-w-0 flex-1 truncate text-left text-sm text-neutral-800 hover:underline"
          title={track.title}
        >
          {track.title}
        </button>
        <span className="hidden text-xs tabular-nums text-muted sm:inline">
          {formatDuration(tts.elapsedSeconds)} / {formatDuration(tts.durationSeconds)}
        </span>
        <div className="hidden h-1 w-32 overflow-hidden rounded-full bg-neutral-200 sm:block">
          <div
            className="h-full bg-neutral-700"
            style={{ width: `${Math.round(progress * 100)}%` }}
          />
        </div>
        <button
          type="button"
          onClick={tts.stop}
          aria-label="Stop listening"
          className="inline-flex h-7 w-7 items-center justify-center rounded text-muted hover:bg-neutral-100"
        >
          <X size={14} />
        </button>
      </div>
    </div>
  );
}
