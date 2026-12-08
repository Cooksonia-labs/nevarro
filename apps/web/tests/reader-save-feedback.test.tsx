import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

/**
 * A confirmation for something that did not happen is worse than no
 * confirmation. The Home reader's Save fired `mutate` and showed "Saved" in the
 * same breath, so offline or on a 500 the reader was told their save succeeded
 * and nothing had been written.
 */

const { toasts, eventState } = vi.hoisted(() => ({
  toasts: [] as { variant: string; message: string }[],
  eventState: { shouldFail: false },
}));

vi.mock('../src/lib/toast', () => ({
  useToast: () => ({
    showToast: (t: { variant: string; message: string }) => toasts.push(t),
    dismissToast: vi.fn(),
  }),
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
  useIssueEvent: () => ({
    mutate: (_vars: unknown, opts?: { onSuccess?: () => void; onError?: (e: Error) => void }) => {
      if (eventState.shouldFail) opts?.onError?.(new Error('offline'));
      else opts?.onSuccess?.();
    },
  }),
  // This factory replaces the whole module, so every hook the overlay calls has
  // to appear here — omitting one makes the component throw on render and the
  // failure surfaces as an unrelated assertion (here, saving) rather than as a
  // missing mock.
  useIssueSummary: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

vi.mock('../src/lib/reader/body-query', () => ({
  useIssueBody: () => ({ data: '<p>body</p>', isLoading: false, isError: false, refetch: vi.fn() }),
}));

vi.mock('../src/lib/reader/tts-context', () => ({
  useTTS: () => ({
    current: null,
    playing: false,
    isSupported: false,
    start: vi.fn(),
    stop: vi.fn(),
  }),
  htmlToReadableText: () => 'body',
  formatDuration: () => '1:00',
}));

vi.mock('../src/lib/delight/save-delight', () => ({ triggerSaveDelight: vi.fn() }));

// The share dialog pulls its own hooks; this test is about the save path.
vi.mock('../src/components/ShareDialog', () => ({ ShareDialog: () => null }));

import { ReaderOverlay } from '../src/components/home/ReaderOverlay';

function openReader() {
  toasts.length = 0;
  return render(<ReaderOverlay issueId="i1" onClose={vi.fn()} />);
}

describe('Home reader save', () => {
  it('confirms only once the save has actually succeeded', async () => {
    eventState.shouldFail = false;
    openReader();

    screen.getByRole('button', { name: /save/i }).click();

    expect(toasts).toEqual([{ variant: 'success', message: 'Saved' }]);
  });

  it('reports a failure instead of claiming success', async () => {
    eventState.shouldFail = true;
    openReader();

    screen.getByRole('button', { name: /save/i }).click();

    expect(toasts.map((t) => t.variant)).toEqual(['error']);
    expect(toasts.some((t) => t.message === 'Saved')).toBe(false);
  });
});
