import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { IssueListItem, StackSummary } from '@nevarro/api-client';

/**
 * Dragging a read out of the Library and into a stack.
 *
 * **A stack holds both.** Dropping a read is ambiguous — you might mean "keep
 * this piece" or "follow this publication" — and a drag cannot ask, so it does
 * both: the pinned edition and its publication. Both writes are idempotent (the
 * newsletter upserts on domain, the edition on its issue key), so dragging a
 * second read from the same publication adds one row, not two.
 *
 * Driven through dnd-kit's keyboard sensor and a stubbed layout, for the reasons
 * in `StackDetailDnd.test.tsx`: jsdom lays nothing out, so collisions can never
 * fire against real 0×0 rects.
 */

const { issuesState, stacksState, addToAnyMutate, showToast } = vi.hoisted(() => ({
  issuesState: { items: [] as IssueListItem[] },
  stacksState: { data: undefined as { stacks: StackSummary[] } | undefined, isLoading: false },
  addToAnyMutate: vi.fn(),
  showToast: vi.fn(),
}));

vi.mock('@nevarro/hooks', () => ({
  useSubscriptions: () => ({ data: { subscriptions: [], categories: [] } }),
  useIssues: () => ({
    data: { pages: [{ items: issuesState.items }] },
    isLoading: false,
    isError: false,
    hasNextPage: false,
    refetch: vi.fn(),
  }),
  useIssueCounts: () => ({ data: undefined }),
  useIssueEvent: () => ({ mutate: vi.fn() }),
  useLibrary: () => ({ data: { items: [] }, isLoading: false, isError: false }),
  useRemoveFromLibrary: () => ({ mutate: vi.fn() }),
  useStacks: () => stacksState,
  useAddToAnyStack: () => ({
    mutate: addToAnyMutate,
    // The drop awaits each write so both land in order.
    mutateAsync: addToAnyMutate,
    isPending: false,
  }),
  useCreateStack: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock('../src/lib/toast', () => ({
  useToast: () => ({ showToast, dismissToast: vi.fn() }),
}));

const { LibrarySpace } = await import('../src/components/home/LibrarySpace');

function issue(over: Partial<IssueListItem> = {}): IssueListItem {
  return {
    id: 'iss-1',
    subject: 'The macro frame after a noisy CPI print',
    snippet: null,
    receivedAt: '2026-03-01T09:00:00.000Z',
    state: 'unread',
    kind: 'NEWSLETTER',
    sourceUrl: null,
    author: null,
    publishedAt: null,
    folder: null,
    tags: [],
    costCents: null,
    costPerRead: null,
    readTimeSeconds: 300,
    bodyState: 'FEED_FULL',
    sender: {
      id: 'snd-1',
      fromName: 'The Diff',
      fromEmail: 'byrne@thediff.co',
      domain: 'thediff.co',
      category: 'finance',
    },
    ...over,
  } as IssueListItem;
}

function stack(): StackSummary {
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

/** jsdom does no layout — see StackDetailDnd.test.tsx. */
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
    if (testId.startsWith('library-row-')) return rect(0, 0, 500, 70);
    if (testId.startsWith('stack-drop-') && testId !== 'stack-drop-panel') {
      return rect(700, 0, 280, 70);
    }
    if (testId === 'drag-overlay') return rect(0, 0, 500, 70);
    return rect(0, 0, 0, 0);
  });
}

async function keyboardDrag(handle: HTMLElement, arrow: string) {
  handle.focus();
  fireEvent.keyDown(handle, { key: ' ', code: 'Space' });
  // The overlay renders only once `onDragStart` has fired — a real signal,
  // where a fixed timeout is a guess that goes flaky under load.
  await waitFor(() => expect(screen.getByTestId('drag-overlay')).toBeInTheDocument());
  fireEvent.keyDown(handle, { key: arrow, code: arrow });
  fireEvent.keyDown(handle, { key: ' ', code: 'Space' });
}

function renderLibrary() {
  return render(<LibrarySpace onOpenReader={vi.fn()} />);
}

describe('Library → stacks drag', () => {
  beforeEach(() => {
    issuesState.items = [issue()];
    stacksState.data = { stacks: [stack()] };
    addToAnyMutate.mockReset();
    addToAnyMutate.mockResolvedValue({ items: [] });
    showToast.mockReset();
    vi.restoreAllMocks();
    stubLayout();
  });

  it('puts the stacks on the same screen as the reads', () => {
    // Home renders one space at a time, so without targets here a Library row
    // has nothing to be dragged onto.
    renderLibrary();
    expect(screen.getByTestId('stack-drop-panel')).toBeInTheDocument();
    expect(screen.getByTestId('stack-drop-stk-1')).toBeInTheDocument();
  });

  it('gives every read a drag handle', () => {
    renderLibrary();
    expect(
      screen.getAllByRole('button', { name: 'Drag The Diff to a stack' }).length,
    ).toBeGreaterThan(0);
  });

  it('adds BOTH the edition and its newsletter to the stack it was dropped on', async () => {
    // Dropping a specific read is ambiguous — "keep this piece" or "follow this
    // publication" — and a drag cannot ask. So it does both, publication first.
    renderLibrary();

    await keyboardDrag(
      screen.getAllByRole('button', { name: 'Drag The Diff to a stack' })[0]!,
      'ArrowRight',
    );

    await waitFor(() => expect(addToAnyMutate).toHaveBeenCalledTimes(2));
    const inputs = addToAnyMutate.mock.calls.map(
      (c) => (c[0] as { stackId: string; input: Record<string, unknown> }).input,
    );
    expect(
      addToAnyMutate.mock.calls.every((c) => (c[0] as { stackId: string }).stackId === 'stk-1'),
    ).toBe(true);

    // The publication, with no issue id.
    expect(inputs[0]).toEqual({
      domain: 'thediff.co',
      name: 'The Diff',
      senderId: 'snd-1',
      category: 'finance',
    });
    // Then the edition itself, keyed by the issue.
    expect(inputs[1]).toMatchObject({ domain: 'thediff.co', issueId: 'iss-1' });
  });

  it('offers a click route in as well as the drag', () => {
    renderLibrary();
    fireEvent.click(screen.getAllByRole('button', { name: 'Add The Diff to a stack' })[0]!);
    expect(screen.getByTestId('add-to-stack-dialog')).toBeInTheDocument();
  });

  it('does not offer to stack a web clip', () => {
    // Web clips hang off a per-user synthetic sender — plumbing, not a
    // publication. A stack of those would be a stack of one reader's own rows.
    issuesState.items = [
      issue({
        id: 'clip-1',
        kind: 'WEB_CLIP',
        sender: {
          id: 'snd-clip',
          fromName: 'Web clips',
          fromEmail: 'web-clips+u1@web-clips.flimsi.local',
          domain: 'web-clips.flimsi.local',
          category: null,
        },
      }),
    ];
    renderLibrary();

    expect(screen.queryByTestId('library-add-to-stack-clip-1')).toBeNull();
    expect(screen.queryByRole('button', { name: /Drag Web clips/ })).toBeNull();
  });
});
