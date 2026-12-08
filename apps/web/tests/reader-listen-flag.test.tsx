import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

/**
 * Listen is withdrawn from the reading view, not deleted.
 *
 * Both directions matter here, and the second one is the point. Asserting only
 * that the button is gone would also pass if someone deleted `tts-context`, the
 * mini-player and the `useTTS` wiring outright — which is exactly what this flag
 * exists to prevent. So the enabled case asserts the control still renders from
 * the code that is still in the tree.
 *
 * See `lib/reader/listen-flag.ts`.
 */
const { flag } = vi.hoisted(() => ({ flag: { enabled: false } }));

vi.mock('../src/lib/reader/listen-flag', () => ({
  get READER_LISTEN_ENABLED() {
    return flag.enabled;
  },
}));

vi.mock('../src/lib/toast', () => ({
  useToast: () => ({ showToast: vi.fn(), dismissToast: vi.fn() }),
}));

vi.mock('@nevarro/hooks', () => ({
  useIssue: () => ({
    data: {
      id: 'i1',
      subject: 'An edition',
      sender: { id: 's1', fromName: 'Sender', fromEmail: 'a@b.com', domain: 'b.com' },
      readTimeSeconds: 60,
      state: 'unread',
      kind: 'newsletter',
    },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useIssueEvent: () => ({ mutate: vi.fn() }),
  useIssueSummary: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

vi.mock('../src/lib/reader/body-query', () => ({
  useIssueBody: () => ({ data: '<p>body</p>', isLoading: false, isError: false, refetch: vi.fn() }),
}));

// Unlike the save test's stub, this one reports a *supported*, idle engine —
// a stub that says `isSupported: false` makes the Listen branch unreachable and
// would let this whole file pass against a deleted feature.
vi.mock('../src/lib/reader/tts-context', () => ({
  useTTS: () => ({
    current: null,
    playing: false,
    durationSeconds: 0,
    elapsedSeconds: 0,
    isSupported: true,
    start: vi.fn(),
    toggle: vi.fn(),
    stop: vi.fn(),
  }),
  htmlToReadableText: () => 'body',
  formatDuration: () => '1:00',
}));

vi.mock('../src/lib/delight/save-delight', () => ({ triggerSaveDelight: vi.fn() }));
vi.mock('../src/components/ShareDialog', () => ({ ShareDialog: () => null }));

import { ReaderOverlay } from '../src/components/home/ReaderOverlay';
import { StartHereHero } from '../src/components/home/StartHereHero';

function openReader() {
  return render(<ReaderOverlay issueId="i1" onClose={vi.fn()} />);
}

const PICK = {
  issueId: 'i1',
  subject: 'An edition',
  reason: 'Because you keep reading Sender',
  sender: { id: 's1', fromName: 'Sender', fromEmail: 'a@b.com', domain: 'b.com' },
};

function renderHero() {
  return render(<StartHereHero pick={PICK as never} onRead={vi.fn()} onFeedback={vi.fn()} />);
}

describe('reader Listen flag', () => {
  it('shows no Listen control while the flag is off', () => {
    flag.enabled = false;
    openReader();

    expect(screen.queryByRole('button', { name: /^listen/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/listen/i)).not.toBeInTheDocument();
  });

  it('leaves the rest of the reading tools alone', () => {
    flag.enabled = false;
    openReader();

    // Withdrawing one tool must not take the floating cluster with it.
    expect(screen.getByRole('button', { name: /summarize/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /share/i })).toBeInTheDocument();
  });

  it('brings the control back when the flag is on, from the code still in the tree', () => {
    flag.enabled = true;
    openReader();

    expect(screen.getByRole('button', { name: /^listen/i })).toBeInTheDocument();
  });
});

/**
 * The Home hero's Listen is a *different* implementation — AI summary plus
 * speech, so it needs a credential — but it is the most prominent Listen in the
 * app, sitting beside "Read now" on the first screen after sign-in. Leaving it
 * while hiding the reader's would both contradict the ask and leave a button
 * that can only error, since the configured Gemini key is for another service.
 */
describe('Home hero Listen flag', () => {
  it('shows no Listen beside Read now while the flag is off', () => {
    flag.enabled = false;
    renderHero();

    expect(screen.getByRole('button', { name: /read now/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^listen/i })).not.toBeInTheDocument();
  });

  it('brings it back when the flag is on', () => {
    flag.enabled = true;
    renderHero();

    expect(screen.getByRole('button', { name: /^listen/i })).toBeInTheDocument();
  });
});
