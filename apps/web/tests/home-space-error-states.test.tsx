import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

/**
 * A failed request must never render as an empty account.
 *
 * "No subscriptions yet" and "Nothing in your library matches that yet" are
 * statements about the user's data. Rendering either because a fetch failed
 * tells them something false about their own account, and hides the fact that
 * anything went wrong — there is no error, no retry, just a wrong answer
 * presented calmly. `DiscoverSpace` already branched on `isError`; these two did
 * not.
 */

const { subsState, issuesState } = vi.hoisted(() => ({
  subsState: { data: undefined as unknown, isLoading: false, isError: false, refetch: vi.fn() },
  issuesState: {
    data: undefined as unknown,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
    hasNextPage: false,
    fetchNextPage: vi.fn(),
    isFetchingNextPage: false,
  },
}));

vi.mock('@nevarro/hooks', () => ({
  useSubscriptions: () => ({ ...subsState }),
  useSubscriptionSummary: () => ({ data: undefined }),
  useSavings: () => ({ data: undefined }),
  useAlternatives: () => ({ data: undefined }),
  useIssues: () => ({ ...issuesState }),
  useIssueCounts: () => ({ data: undefined }),
  // The Kept shelf. Not the subject of these cases — a quiet stub so the
  // Saved-shelf and search branches below stay the thing under test.
  useLibrary: () => ({ data: undefined, isLoading: false, isError: false }),
  useRemoveFromLibrary: () => ({ mutate: vi.fn() }),
  useIssueEvent: () => ({ mutate: vi.fn() }),
  // Library rows drag into a stack, so the space reads the stacks list too.
  // Quiet stubs — the error branches below stay the thing under test.
  useStacks: () => ({ data: { stacks: [] }, isLoading: false }),
  useAddToAnyStack: () => ({ mutate: vi.fn(), isPending: false }),
  useCreateStack: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock('../src/lib/toast', () => ({ useToast: () => ({ showToast: vi.fn() }) }));

import { MoneySpace } from '../src/components/home/MoneySpace';
import { LibrarySpace } from '../src/components/home/LibrarySpace';

describe('MoneySpace', () => {
  it('shows an error with a retry when subscriptions fail to load', () => {
    subsState.isError = true;
    subsState.data = undefined;

    render(
      <MemoryRouter>
        <MoneySpace />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('error-state')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    // The claim that would otherwise be made about the user's account.
    expect(screen.queryByText(/No subscriptions yet/i)).toBeNull();
  });
});

describe('LibrarySpace', () => {
  it('shows an error with a retry when the search fails', () => {
    subsState.isError = false;
    // The results branch only renders in "results mode". Picking a category
    // gets there synchronously; typing would have to clear the search debounce.
    subsState.data = { categories: ['Tech'], subscriptions: [] };
    issuesState.isError = true;
    issuesState.data = undefined;

    render(
      <MemoryRouter>
        <LibrarySpace onOpenReader={vi.fn()} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Tech' }));

    expect(screen.getByTestId('error-state')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.queryByText(/No matches/i)).toBeNull();
    // The count chip claimed "0 found" on a failed request too.
    expect(screen.queryByText(/0\+? found/)).toBeNull();
  });
});
