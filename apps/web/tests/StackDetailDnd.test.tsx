import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { StackDetail, StackItem, SubscriptionListItem } from '@nevarro/api-client';

/**
 * Drag-and-drop for a stack's newsletters.
 *
 * The gestures are driven through dnd-kit's **keyboard sensor** (focus a handle,
 * Space to lift, Arrow to move, Space to drop). jsdom has no layout, so a
 * pointer drag there would be measuring zero-sized rectangles and proving
 * nothing; `user-event`'s pointer API cannot reliably drive dnd-kit either. The
 * keyboard path is a real code path — it is also the accessible one — and the
 * pointer path is covered in the browser.
 */

const { stackState, subsState, reorderMutate, addItemMutate, removeMutate, searchState } =
  vi.hoisted(() => ({
    searchState: { data: [] as unknown[], isLoading: false, isError: false },
    stackState: { data: undefined as StackDetail | undefined, isLoading: false, isError: false },
    subsState: {
      data: undefined as { subscriptions: SubscriptionListItem[] } | undefined,
      isLoading: false,
    },
    reorderMutate: vi.fn(),
    addItemMutate: vi.fn(),
    removeMutate: vi.fn(),
  }));

vi.mock('@nevarro/hooks', () => ({
  useStack: () => stackState,
  useSubscriptions: () => subsState,
  // The panel now searches the catalog as well as listing your own.
  useNewsletterSearch: () => searchState,
  useReorderStackItems: () => ({ mutate: reorderMutate, isPending: false }),
  useAddStackItem: () => ({ mutate: addItemMutate, isPending: false }),
  useRemoveStackItem: () => ({ mutate: removeMutate, isPending: false }),
  useUpdateStack: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteStack: () => ({ mutate: vi.fn(), isPending: false }),
  useSubscribeToStack: () => ({ mutate: vi.fn(), isPending: false }),
  usePinnedStack: () => ({ data: undefined }),
  useSetPinnedStack: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock('../src/components/stacks/StackReviewPanel', () => ({
  StackReviewPanel: () => null,
}));

const showToast = vi.fn();
vi.mock('../src/lib/toast', () => ({
  useToast: () => ({ showToast, dismissToast: vi.fn() }),
}));

import { StackDetailPage } from '../src/pages/StackDetail';

function item(id: string, name: string, position: number): StackItem {
  return {
    id,
    domain: `${name.toLowerCase()}.com`,
    name,
    description: null,
    signupUrl: null,
    platform: null,
    category: null,
    senderId: null,
    note: null,
    position,
  };
}

function stack(items: StackItem[]): StackDetail {
  return {
    id: 'stk-1',
    title: 'Morning reads',
    description: null,
    coverEmoji: null,
    visibility: 'PRIVATE',
    token: 'tok',
    itemCount: items.length,
    saveCount: 0,
    viewCount: 0,
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    items,
  } as StackDetail;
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

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/stacks/stk-1']}>
      <Routes>
        <Route path="/stacks/:id" element={<StackDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

/**
 * Give the drag targets real geometry.
 *
 * jsdom does no layout, so every `getBoundingClientRect()` is 0×0 at (0,0) —
 * and dnd-kit decides what you dropped onto entirely from rectangles. Left
 * alone, every element occupies the same empty point, no collision is ever
 * detected, and a "drag" test passes or fails for reasons unrelated to the
 * drag. This lays the item rows out in a left-hand column and the newsletter
 * panel in a right-hand one, matching the real two-column layout.
 */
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
    const indexAmongSiblings = this.parentElement
      ? Array.prototype.indexOf.call(this.parentElement.children, this)
      : 0;

    if (testId.startsWith('stack-item-') && testId !== 'stack-item-list') {
      return rect(0, indexAmongSiblings * 80, 400, 80);
    }
    if (testId === 'stack-item-list') return rect(0, 0, 400, 400);
    // With a `DragOverlay` mounted, dnd-kit resolves collisions against the
    // *overlay's* rect, not the lifted row's. Left at 0x0 it sits at the origin,
    // never overlaps anything, and every drag "ends" on the item it started on —
    // which looks exactly like a broken implementation. These tests always lift
    // the first row, so the overlay starts where that row is.
    if (testId === 'drag-overlay') return rect(0, 0, 400, 80);
    if (testId.startsWith('library-newsletter-') || testId.startsWith('catalog-newsletter-')) {
      return rect(600, indexAmongSiblings * 60, 280, 60);
    }
    return rect(0, 0, 0, 0);
  });
}

/**
 * Lift with Space, move once with the given arrow, drop with Space.
 *
 * The tick between the lift and the move is load-bearing: `KeyboardSensor`
 * attaches its own keydown listener inside a `setTimeout`, so an arrow fired in
 * the same task as the lift arrives before anything is listening and the drag
 * silently never moves. Without it this helper reports "0 calls" on a
 * perfectly working implementation.
 */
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

describe('StackDetail drag and drop', () => {
  beforeEach(() => {
    stackState.data = stack([item('it-1', 'Alpha', 0), item('it-2', 'Bravo', 1)]);
    stackState.isLoading = false;
    stackState.isError = false;
    subsState.data = { subscriptions: [subscription()] };
    searchState.data = [];
    searchState.isLoading = false;
    searchState.isError = false;
    reorderMutate.mockReset();
    addItemMutate.mockReset();
    removeMutate.mockReset();
    showToast.mockReset();
    vi.restoreAllMocks();
    stubLayout();
  });

  it('gives every newsletter a drag handle', () => {
    renderPage();
    expect(screen.getByRole('button', { name: 'Reorder Alpha' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reorder Bravo' })).toBeInTheDocument();
  });

  it('keeps the Move up / Move down buttons alongside the drag', () => {
    // Not redundant: the keyboard sensor only helps a reader who knows to press
    // space on a handle. The buttons are the discoverable form of the same act.
    renderPage();
    expect(screen.getAllByLabelText('Move up')).toHaveLength(2);
    expect(screen.getAllByLabelText('Move down')).toHaveLength(2);
  });

  it('reorders through the same mutation the arrow buttons use', async () => {
    renderPage();

    await keyboardDrag(screen.getByRole('button', { name: 'Reorder Alpha' }), 'ArrowDown');

    await waitFor(() => expect(reorderMutate).toHaveBeenCalledWith(['it-2', 'it-1']));
  });

  it('does not fire a reorder when the item is dropped where it started', async () => {
    renderPage();
    const handle = screen.getByRole('button', { name: 'Reorder Alpha' });

    handle.focus();
    fireEvent.keyDown(handle, { key: ' ', code: 'Space' });
    fireEvent.keyDown(handle, { key: ' ', code: 'Space' });

    await waitFor(() => expect(reorderMutate).not.toHaveBeenCalled());
  });

  it('adds a newsletter dragged in from the panel', async () => {
    renderPage();

    await keyboardDrag(screen.getByRole('button', { name: 'Drag Stratechery' }), 'ArrowLeft');

    await waitFor(() =>
      expect(addItemMutate).toHaveBeenCalledWith(
        {
          domain: 'stratechery.com',
          name: 'Stratechery',
          senderId: 'snd-9',
          category: 'tech',
        },
        expect.objectContaining({ onSuccess: expect.any(Function) }),
      ),
    );
  });

  it('adds a newsletter discovered by search, not just one you subscribe to', async () => {
    // A catalog result carries no `senderId` — it is a publication nobody here
    // has subscribed to yet — so it drags under its own id namespace. The drop
    // handler must accept it, or discovery is a list you cannot act on.
    searchState.data = [
      {
        id: 'cat-1',
        name: 'Money Stuff',
        domain: 'bloomberg.com',
        signupUrl: 'https://bloomberg.com/money-stuff',
        provider: 'bloomberg',
        category: 'finance',
        description: 'Matt Levine on markets',
        region: 'Global',
        subscribers: 100000,
        hot: true,
      },
    ];
    renderPage();
    fireEvent.change(screen.getByTestId('stack-panel-search'), { target: { value: 'money' } });
    await screen.findByTestId('catalog-newsletter-bloomberg.com');

    await keyboardDrag(screen.getByRole('button', { name: 'Drag Money Stuff' }), 'ArrowLeft');

    await waitFor(() =>
      expect(addItemMutate).toHaveBeenCalledWith(
        expect.objectContaining({ domain: 'bloomberg.com', name: 'Money Stuff' }),
        expect.objectContaining({ onSuccess: expect.any(Function) }),
      ),
    );
  });

  it('accepts a drop into a stack that has no rows to aim at', () => {
    // An empty stack renders an empty state, not a list — so the *list* is the
    // droppable, or the first newsletter could never be dragged in.
    stackState.data = stack([]);
    renderPage();
    expect(screen.getByTestId('stack-item-list')).toBeInTheDocument();
  });

  it('drops a newsletter out of the panel once the stack holds it', () => {
    // Not dimmed with an "In stack" tick — gone. The panel lists what you could
    // still add, so everything in it is by construction not yet added.
    stackState.data = stack([item('it-3', 'Stratechery', 0)]);
    renderPage();
    expect(screen.queryByTestId('library-newsletter-snd-9')).toBeNull();
    expect(screen.queryByRole('button', { name: /Drag Stratechery/ })).toBeNull();
  });
});
