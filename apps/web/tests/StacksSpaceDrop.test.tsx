import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { StackSummary, SubscriptionListItem } from '@nevarro/api-client';

/**
 * Dropping one of your newsletters straight onto a stack card.
 *
 * Driven through the keyboard sensor for the same reason as the detail page:
 * jsdom has no layout, so the rectangles dnd-kit resolves collisions with have
 * to be stubbed either way, and the keyboard path is a real (and accessible)
 * code path. The pointer gesture is verified in a browser.
 */

const { stacksState, subsState, addToAnyMutate, searchState } = vi.hoisted(() => ({
  searchState: { data: [] as unknown[], isLoading: false, isError: false },
  stacksState: { data: undefined as { stacks: StackSummary[] } | undefined, isLoading: false },
  subsState: {
    data: undefined as { subscriptions: SubscriptionListItem[] } | undefined,
    isLoading: false,
  },
  addToAnyMutate: vi.fn(),
}));

vi.mock('@nevarro/hooks', () => ({
  useStacks: () => stacksState,
  useSubscriptions: () => subsState,
  // The panel now searches the catalog as well as listing your own.
  useNewsletterSearch: () => searchState,
  useAddToAnyStack: () => ({ mutate: addToAnyMutate, isPending: false }),
  usePinnedStack: () => ({ data: undefined }),
  useSetPinnedStack: () => ({ mutate: vi.fn(), isPending: false }),
}));

// The other shelves and the walkthrough are not what this covers, and each
// pulls in its own queries.
vi.mock('../src/components/stacks/SavedStacksSection', () => ({
  SavedStacksSection: () => null,
}));
vi.mock('../src/components/stacks/ExploreStacksSection', () => ({
  ExploreStacksSection: () => null,
}));
vi.mock('../src/components/stacks/StacksRollupPanel', () => ({ StacksRollupPanel: () => null }));
vi.mock('../src/components/stacks/StacksIntro', () => ({ StacksIntro: () => null }));
vi.mock('../src/components/stacks/CreateStackDialog', () => ({ CreateStackDialog: () => null }));
vi.mock('../src/components/stacks/AddToStackDialog', () => ({
  AddToStackDialog: ({ newsletter }: { newsletter: { name: string } }) => (
    <div data-testid="add-to-stack-dialog">{newsletter.name}</div>
  ),
}));

const showToast = vi.fn();
vi.mock('../src/lib/toast', () => ({
  useToast: () => ({ showToast, dismissToast: vi.fn() }),
}));

import { StacksSpace } from '../src/components/home/StacksSpace';

function stackSummary(): StackSummary {
  return {
    id: 'stk-1',
    title: 'Morning reads',
    description: null,
    coverEmoji: null,
    visibility: 'PRIVATE',
    itemCount: 0,
    saveCount: 0,
    previewDomains: [],
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
  } as StackSummary;
}

function subscription(): SubscriptionListItem {
  return {
    id: 'sub-1',
    senderId: 'snd-9',
    senderName: 'Stratechery',
    senderDomain: 'stratechery.com',
    category: 'tech',
    status: 'ACTIVE',
    monthlyCostCents: 0,
    issuesReceivedLast90Days: 4,
    issuesReadLast90Days: 2,
    issuesUnreadLast30Days: 0,
    readRate: 0.5,
    costPerReadCents: null,
  };
}

/** See `StackDetailDnd.test.tsx` — jsdom lays nothing out, so the drop targets
 *  need rectangles or no collision is ever detected. */
function stubLayout() {
  const rect = (x: number, y: number, width: number, height: number): DOMRect =>
    ({
      x,
      y,
      width,
      height,
      top: y,
      left: x,
      right: x + width,
      bottom: y + height,
      toJSON: () => ({}),
    }) as DOMRect;

  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: Element,
  ): DOMRect {
    const testId = this.getAttribute('data-testid') ?? '';
    if (testId.startsWith('stack-drop-')) return rect(0, 0, 400, 120);
    if (testId.startsWith('library-newsletter-')) return rect(600, 0, 280, 60);
    // The overlay is what collisions are measured against once a drag starts.
    if (testId === 'drag-overlay') return rect(600, 0, 280, 60);
    return rect(0, 0, 0, 0);
  });
}

async function keyboardDrag(handle: HTMLElement, arrow: string) {
  handle.focus();
  fireEvent.keyDown(handle, { key: ' ', code: 'Space' });
  // Wait for the lift to actually be up, rather than for a fixed tick.
  // `KeyboardSensor` binds its keydown listener inside a `setTimeout`, so an
  // arrow fired too early lands before anything is listening and the drag never
  // moves. A `setTimeout(0)` is enough on an idle machine and NOT enough under a
  // loaded full-suite run — which is a flaky test, not a flaky feature. The
  // overlay only renders once `onDragStart` has fired, so it is the real signal.
  await waitFor(() => expect(screen.getByTestId('drag-overlay')).toBeInTheDocument());
  fireEvent.keyDown(handle, { key: arrow, code: arrow });
  fireEvent.keyDown(handle, { key: ' ', code: 'Space' });
}

describe('StacksSpace — drop a newsletter onto a stack', () => {
  beforeEach(() => {
    stacksState.data = { stacks: [stackSummary()] };
    subsState.data = { subscriptions: [subscription()] };
    addToAnyMutate.mockReset();
    showToast.mockReset();
    vi.restoreAllMocks();
    stubLayout();
    window.localStorage.setItem('nevarro:stacks:intro-seen', '1');
  });

  it('renders your newsletters beside your stacks', () => {
    render(
      <MemoryRouter>
        <StacksSpace />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('newsletter-library-panel')).toBeInTheDocument();
    expect(screen.getByTestId('stack-drop-stk-1')).toBeInTheDocument();
  });

  it('adds the newsletter to the stack it was dropped on', async () => {
    render(
      <MemoryRouter>
        <StacksSpace />
      </MemoryRouter>,
    );

    await keyboardDrag(screen.getByRole('button', { name: 'Drag Stratechery' }), 'ArrowLeft');

    await waitFor(() =>
      expect(addToAnyMutate).toHaveBeenCalledWith(
        {
          stackId: 'stk-1',
          input: {
            domain: 'stratechery.com',
            name: 'Stratechery',
            senderId: 'snd-9',
            category: 'tech',
          },
        },
        expect.objectContaining({ onSuccess: expect.any(Function) }),
      ),
    );
  });

  it('offers the pick-a-stack dialog as the non-drag route in', () => {
    // There is no single target stack on this surface, so the plus opens the
    // existing "which stack?" dialog rather than guessing one.
    render(
      <MemoryRouter>
        <StacksSpace />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByTestId('library-add-snd-9'));

    expect(screen.getByTestId('add-to-stack-dialog')).toHaveTextContent('Stratechery');
  });
});
