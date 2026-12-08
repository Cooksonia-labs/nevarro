import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/**
 * The listen mini-player.
 *
 * `main.tsx` mounts this as a *sibling* of `<RouterProvider>` — deliberately, so
 * playback survives navigation — which means it renders with no router above it.
 * It also returns `null` until a track is playing, so for a long time nothing
 * exercised that combination: the first press of Listen rendered a react-router
 * `<Link>` against a null navigation context, and because the player sits above
 * every `PageBoundary` (those wrap route elements only) the throw unmounted the
 * whole app instead of one route. Listen white-screened the reader from the day
 * the feature shipped.
 *
 * So the load-bearing assertion here is the unglamorous one: this renders
 * router-free. Navigation goes through `getRouter().navigate`, the same escape
 * hatch `AskCitations` uses and `router.tsx` documents.
 */
const { navigate } = vi.hoisted(() => ({ navigate: vi.fn() }));
vi.mock('../src/router', () => ({ getRouter: () => ({ navigate }) }));

class UtteranceStub {
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  rate = 1;
  constructor(public text: string) {}
}

beforeEach(() => {
  navigate.mockReset();
  // jsdom ships no speech synthesis, and `TTSProvider` treats its absence as
  // "unsupported" and refuses to start — which would make every assertion below
  // pass against a player that never rendered.
  Object.defineProperty(window, 'speechSynthesis', {
    configurable: true,
    writable: true,
    value: { speak: vi.fn(), cancel: vi.fn(), pause: vi.fn(), resume: vi.fn() },
  });
  (window as unknown as { SpeechSynthesisUtterance: unknown }).SpeechSynthesisUtterance =
    UtteranceStub;
});

const { TTSProvider, useTTS } = await import('../src/lib/reader/tts-context');
const { TTSMiniPlayer } = await import('../src/components/issue/TTSMiniPlayer');

const TRACK = {
  issueId: 'iss_weekly_1',
  title: 'The Weekly Roundup — issue 42',
  text: 'First sentence. Second sentence. Third sentence.',
};

/** Stands in for the reader's Listen button, which is what sets `current`. */
function ListenTrigger() {
  const tts = useTTS();
  return (
    <button type="button" onClick={() => tts.start(TRACK)}>
      listen
    </button>
  );
}

/** No router, exactly as `main.tsx` mounts it. */
function renderPlayer() {
  return render(
    <TTSProvider>
      <ListenTrigger />
      <TTSMiniPlayer />
    </TTSProvider>,
  );
}

describe('TTSMiniPlayer', () => {
  it('is dormant until something plays', () => {
    renderPlayer();
    expect(screen.queryByTestId('tts-mini-player')).not.toBeInTheDocument();
  });

  it('renders with no router above it when playback starts', async () => {
    const user = userEvent.setup();
    renderPlayer();

    // Before the fix this threw out of react-router's `useHref` invariant
    // rather than failing an assertion.
    await user.click(screen.getByRole('button', { name: 'listen' }));

    expect(screen.getByTestId('tts-mini-player')).toBeInTheDocument();
    expect(screen.getByText(TRACK.title)).toBeInTheDocument();
  });

  it('navigates to the issue imperatively instead of through a <Link>', async () => {
    const user = userEvent.setup();
    renderPlayer();
    await user.click(screen.getByRole('button', { name: 'listen' }));

    await user.click(screen.getByRole('button', { name: TRACK.title }));

    expect(navigate).toHaveBeenCalledWith(`/issue/${TRACK.issueId}`);
  });

  it('stops playback and disappears', async () => {
    const user = userEvent.setup();
    renderPlayer();
    await user.click(screen.getByRole('button', { name: 'listen' }));

    await user.click(screen.getByRole('button', { name: 'Stop listening' }));

    expect(screen.queryByTestId('tts-mini-player')).not.toBeInTheDocument();
    expect(window.speechSynthesis.cancel).toHaveBeenCalled();
  });
});
