import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { NewsletterSourceDto, SourceSubscriptionStatus } from '@nevarro/api-client';

/**
 * House convention: mock `@nevarro/hooks` wholesale with `vi.hoisted()` state and
 * render the component bare (no QueryClientProvider).
 */
const { state, cache, subscribeMutate, ackMutate, captured } = vi.hoisted(() => ({
  state: {
    data: undefined as { items: NewsletterSourceDto[]; nextCursor: null } | undefined,
    isLoading: false,
    isError: false,
  },
  /** The params the component asked `useSources` for — the exclusion is a
   *  request the server has to be told to honour, so it is asserted here. */
  captured: { sourcesParams: undefined as Record<string, unknown> | undefined },
  /**
   * Stands in for the one react-query cache entry the component reads.
   *
   * Both real mutations `setQueryData` into `sourceSubscriptionQueryKey` before
   * the caller's own `onSuccess` runs, so a mock that writes here and *then*
   * invokes `onSuccess` reproduces the real ordering. Driving the modal purely
   * from an `onSuccess` argument would test a path the component no longer has.
   */
  cache: { current: null as SourceSubscriptionStatus | null },
  subscribeMutate: vi.fn(),
  ackMutate: vi.fn(),
}));

vi.mock('@nevarro/hooks', () => ({
  useSources: (params?: Record<string, unknown>) => {
    captured.sourcesParams = params;
    return { ...state, refetch: vi.fn() };
  },
  useSourceSubscription: () => ({ data: cache.current ?? undefined }),
  useSubscribeToSource: () => ({ mutate: subscribeMutate, isPending: false }),
  useAckSourceVerification: () => ({ mutate: ackMutate, isPending: false }),
}));

vi.mock('../src/lib/delight/subscribe-delight', () => ({
  triggerSubscribeDelight: vi.fn(),
}));

const showToast = vi.fn();
vi.mock('../src/lib/toast', () => ({
  useToast: () => ({ showToast, dismissToast: vi.fn() }),
}));

import { SourcesGrid } from '../src/components/sources/SourcesGrid';

function source(overrides: Partial<NewsletterSourceDto> = {}): NewsletterSourceDto {
  return {
    id: 'src-1',
    domain: 'aviationweek.com',
    name: 'Aviation Week',
    description: 'Aerospace intelligence newsletter',
    category: 'aerospace',
    website: null,
    signupUrl: null,
    rssUrl: null,
    platform: null,
    apiAvailable: false,
    status: 'ACTIVE',
    senderId: null,
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    subscribed: false,
    ...overrides,
  };
}

function activeStatus(): SourceSubscriptionStatus {
  return {
    subscriptionId: 'sub-1',
    sourceId: 'src-1',
    sourceName: 'Aviation Week',
    domain: 'aviationweek.com',
    provisionState: 'ACTIVE',
    detail: 'Seeded 2 recent editions.',
    verificationUrl: null,
    issuesSeeded: 2,
    updatedAt: '2026-08-01T00:00:00.000Z',
  };
}

/**
 * A subscribe that lands: seed the cache the way the real hook does, then run
 * the caller's `onSuccess`. Order matters — the component reads the cache.
 */
function resolvesTo(status: SourceSubscriptionStatus) {
  return (_vars: unknown, opts?: { onSuccess?: (s: SourceSubscriptionStatus) => void }) => {
    cache.current = status;
    opts?.onSuccess?.(status);
  };
}

function needsVerification(): SourceSubscriptionStatus {
  return {
    ...activeStatus(),
    provisionState: 'VERIFICATION_REQUIRED',
    verificationUrl: 'https://aviationweek.com/subscribe',
    issuesSeeded: 0,
  };
}

describe('SourcesGrid', () => {
  beforeEach(() => {
    state.data = { items: [source()], nextCursor: null };
    state.isLoading = false;
    state.isError = false;
    cache.current = null;
    subscribeMutate.mockReset();
    ackMutate.mockReset();
    showToast.mockReset();
  });

  it('renders a source card with its category and description', () => {
    render(<SourcesGrid />);
    expect(screen.getByTestId('source-card-src-1')).toBeInTheDocument();
    expect(screen.getByText('Aviation Week')).toBeInTheDocument();
    expect(screen.getByText('Aerospace intelligence newsletter')).toBeInTheDocument();
    expect(screen.getByText('aerospace')).toBeInTheDocument();
    expect(screen.getByTestId('source-subscribe-src-1')).toBeInTheDocument();
  });

  it('renders nothing at all when the registry is empty', () => {
    state.data = { items: [], nextCursor: null };
    const { container } = render(<SourcesGrid />);
    // An empty catalogue is a normal early state, not an error surface.
    expect(container).toBeEmptyDOMElement();
  });

  it('shows a retry affordance when the listing fails', () => {
    state.isError = true;
    state.data = undefined;
    render(<SourcesGrid />);
    expect(screen.getByText('Couldn’t load sources')).toBeInTheDocument();
  });

  it('hides an already-followed source rather than badging it', () => {
    // The server excludes these (`excludeSubscribed`); this is the belt for a
    // page cached before that applied. Either way the grid is things you don't
    // have — a "Subscribed" tick would be one more thing to scroll past.
    state.data = { items: [source({ subscribed: true })], nextCursor: null };
    render(<SourcesGrid />);
    expect(screen.queryByTestId('source-card-src-1')).toBeNull();
    expect(screen.queryByTestId('source-subscribe-src-1')).toBeNull();
    expect(screen.queryByTestId('sources-grid')).toBeNull();
  });

  it('asks the API to leave out what the reader already follows', () => {
    render(<SourcesGrid />);
    expect(captured.sourcesParams).toEqual(expect.objectContaining({ excludeSubscribed: true }));
  });

  it('takes the card out of the grid on subscribe, without waiting for a refetch', () => {
    state.data = {
      items: [source(), source({ id: 'src-2', domain: 'other.com' })],
      nextCursor: null,
    };
    subscribeMutate.mockImplementation(resolvesTo(activeStatus()));
    render(<SourcesGrid />);

    fireEvent.click(screen.getByTestId('source-subscribe-src-1'));

    expect(screen.queryByTestId('source-card-src-1')).toBeNull();
    // Its neighbour is untouched — this hides one card, not the grid.
    expect(screen.getByTestId('source-card-src-2')).toBeInTheDocument();
  });

  it('keeps the status modal when the subscribed card was the last one', () => {
    // The grid empties on the same click that opens the modal. Returning null
    // for an empty grid would unmount the modal the reader is waiting on.
    subscribeMutate.mockImplementation(resolvesTo(activeStatus()));
    render(<SourcesGrid />);

    fireEvent.click(screen.getByTestId('source-subscribe-src-1'));

    expect(screen.queryByTestId('sources-grid')).toBeNull();
    expect(screen.getByTestId('subscription-status-modal')).toBeInTheDocument();
  });

  it('opens the status modal on subscribe and shows the outcome', () => {
    subscribeMutate.mockImplementation(resolvesTo(activeStatus()));
    render(<SourcesGrid />);

    fireEvent.click(screen.getByTestId('source-subscribe-src-1'));

    expect(subscribeMutate).toHaveBeenCalledWith(
      { sourceId: 'src-1' },
      expect.objectContaining({ onSuccess: expect.any(Function) }),
    );
    expect(screen.getByTestId('subscription-status-modal')).toBeInTheDocument();
    expect(screen.getByTestId('subscription-state-ACTIVE')).toBeInTheDocument();
    expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'success' }));
  });

  it('rolls the card back and does not open the modal when subscribing fails', () => {
    subscribeMutate.mockImplementation((_vars, opts) => opts?.onError?.(new Error('nope')));
    render(<SourcesGrid />);

    fireEvent.click(screen.getByTestId('source-subscribe-src-1'));

    expect(screen.queryByTestId('subscription-status-modal')).toBeNull();
    expect(screen.getByTestId('source-subscribe-src-1')).toBeInTheDocument();
    expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'error' }));
  });

  it('Continue opens the publisher page AND records the handoff', () => {
    const open = vi.fn();
    vi.stubGlobal('open', open);
    subscribeMutate.mockImplementation(resolvesTo(needsVerification()));
    render(<SourcesGrid />);

    fireEvent.click(screen.getByTestId('source-subscribe-src-1'));
    fireEvent.click(screen.getByTestId('subscription-status-continue'));

    expect(open).toHaveBeenCalledWith(
      'https://aviationweek.com/subscribe',
      '_blank',
      'noopener,noreferrer',
    );
    // Opening without recording would lose the fact that we're waiting on them.
    expect(ackMutate).toHaveBeenCalledWith('src-1');
    vi.unstubAllGlobals();
  });

  it('does not celebrate a subscribe that still needs verification', () => {
    subscribeMutate.mockImplementation(resolvesTo(needsVerification()));
    render(<SourcesGrid />);
    fireEvent.click(screen.getByTestId('source-subscribe-src-1'));

    expect(showToast).not.toHaveBeenCalledWith(expect.objectContaining({ variant: 'success' }));
  });

  it('shows the handoff landing without a page reload', () => {
    // The reason this component reads the query instead of local state.
    //
    // A reader hands off to the publisher, finishes there, and the edition
    // arrives minutes or days later. Nothing calls `onSuccess` at that moment —
    // the poll (or a window refocus) simply refreshes the cache. Held in
    // `useState`, the modal would still read VERIFICATION_REQUIRED until a full
    // page reload, which is exactly the bug this fixes.
    subscribeMutate.mockImplementation(resolvesTo(needsVerification()));
    const { rerender } = render(<SourcesGrid />);

    fireEvent.click(screen.getByTestId('source-subscribe-src-1'));
    expect(screen.getByTestId('subscription-state-VERIFICATION_REQUIRED')).toBeInTheDocument();

    // The poll lands. No mutation, no callback — just fresher cache.
    cache.current = activeStatus();
    // A fresh element, not the same one: React bails out of a re-render given a
    // referentially identical element, and the assertion below would then pass
    // for the wrong reason.
    rerender(<SourcesGrid />);

    expect(screen.getByTestId('subscription-state-ACTIVE')).toBeInTheDocument();
    expect(screen.queryByTestId('subscription-state-VERIFICATION_REQUIRED')).toBeNull();
  });
});
