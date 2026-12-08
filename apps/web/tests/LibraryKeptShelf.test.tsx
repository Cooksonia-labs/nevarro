import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { KeptIssueItem } from '@nevarro/api-client';

/**
 * The Kept shelf's remove control.
 *
 * Filing was one-way from Library: keeping is reachable from the Recently saved
 * card and undoable from its toast, but once that toast was gone the shelf
 * listed an edition with no way to un-file it. Removal belongs on the shelf
 * that shows the state.
 *
 * Only the Kept shelf gets it. "Saved" and "Up next" are projections of a
 * derived state — there is no row to delete — so a remove control there would
 * be a button that cannot do what it says.
 */
const { libraryState, removeMutate } = vi.hoisted(() => ({
  libraryState: { data: undefined as unknown, isLoading: false, isError: false },
  removeMutate: vi.fn(),
}));

vi.mock('@nevarro/hooks', () => ({
  useSubscriptions: () => ({ data: { subscriptions: [], categories: [] } }),
  useIssues: () => ({
    data: undefined,
    isLoading: false,
    isError: false,
    hasNextPage: false,
    refetch: vi.fn(),
  }),
  useIssueCounts: () => ({ data: undefined }),
  useIssueEvent: () => ({ mutate: vi.fn() }),
  useLibrary: () => ({ ...libraryState }),
  useRemoveFromLibrary: () => ({ mutate: removeMutate }),
  // Library rows are draggable into a stack, so the space now reads the stacks
  // list and its add mutation too.
  useStacks: () => ({ data: { stacks: [] }, isLoading: false }),
  useAddToAnyStack: () => ({ mutate: vi.fn(), isPending: false }),
  useCreateStack: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock('../src/lib/toast', () => ({
  useToast: () => ({ showToast: vi.fn(), dismissToast: vi.fn() }),
}));

const { LibrarySpace } = await import('../src/components/home/LibrarySpace');

function kept(over: Partial<KeptIssueItem> = {}): KeptIssueItem {
  return {
    id: 'k1',
    subject: 'The macro frame after a noisy CPI print',
    snippet: null,
    receivedAt: '2026-03-01T09:00:00.000Z',
    keptAt: '2026-03-02T09:00:00.000Z',
    state: 'read',
    kind: 'newsletter',
    sourceUrl: null,
    author: null,
    publishedAt: null,
    folder: null,
    tags: [],
    costCents: null,
    costPerRead: null,
    readTimeSeconds: 300,
    sender: {
      id: 's1',
      fromName: 'Money Stuff',
      fromEmail: 'ms@bloomberg.test',
      domain: 'bloomberg.test',
      category: null,
    },
    ...over,
  } as KeptIssueItem;
}

beforeEach(() => {
  libraryState.data = undefined;
  removeMutate.mockClear();
});

describe('the Kept shelf', () => {
  it('offers a way to un-file a kept edition', async () => {
    libraryState.data = { items: [kept()] };
    render(<LibrarySpace onOpenReader={vi.fn()} />);

    const remove = screen.getByRole('button', { name: /^Remove .* from library$/ });
    await userEvent.click(remove);
    expect(removeMutate).toHaveBeenCalledWith('k1');
  });

  it('names the control with the subject so rows stay distinguishable', () => {
    libraryState.data = { items: [kept(), kept({ id: 'k2', subject: 'A second edition' })] };
    render(<LibrarySpace onOpenReader={vi.fn()} />);
    expect(
      screen.getByRole('button', { name: /^Remove “A second edition” from library$/ }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /from library$/ })).toHaveLength(2);
  });

  it('keeps the control a sibling of the row, never nested inside it', () => {
    libraryState.data = { items: [kept()] };
    render(<LibrarySpace onOpenReader={vi.fn()} />);
    const row = screen.getByRole('button', { name: /^Open “The macro frame/ });
    const remove = screen.getByRole('button', { name: /^Remove .* from library$/ });
    // A <button> inside a <button> is invalid HTML and browsers disagree about
    // which one a click reaches.
    expect(row.contains(remove)).toBe(false);
  });

  it('does not offer removal on shelves that only project a derived state', () => {
    // "Saved" is `filter: 'saved'` — a projection of the newest lifecycle event,
    // with no row to delete. A remove control there could not do what it says.
    libraryState.data = { items: [] };
    render(<LibrarySpace onOpenReader={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /from library$/ })).not.toBeInTheDocument();
  });

  it('opens the edition when the row itself is clicked', async () => {
    const onOpenReader = vi.fn();
    libraryState.data = { items: [kept()] };
    render(<LibrarySpace onOpenReader={onOpenReader} />);
    await userEvent.click(screen.getByRole('button', { name: /^Open “The macro frame/ }));
    expect(onOpenReader).toHaveBeenCalledWith('k1');
  });
});
