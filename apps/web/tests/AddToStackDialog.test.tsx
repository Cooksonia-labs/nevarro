import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const { mockAdd, mockCreate, mockSearch } = vi.hoisted(() => ({
  mockAdd: vi.fn(),
  mockCreate: vi.fn(),
  mockSearch: vi.fn(),
}));

vi.mock('@nevarro/hooks', () => ({
  useStacks: () => ({
    data: {
      stacks: [
        { id: 's1', title: 'AI reads', coverEmoji: '🤖', itemCount: 2, previewDomains: [] },
        { id: 's2', title: 'Investing', coverEmoji: '', itemCount: 0, previewDomains: [] },
      ],
    },
    isLoading: false,
  }),
  useAddToAnyStack: () => ({
    mutate: mockAdd,
    // The dialog awaits each write so "both" lands in order.
    mutateAsync: mockAdd,
    isPending: false,
  }),
  useCreateStack: () => ({ mutate: mockCreate, isPending: false, reset: vi.fn() }),
  useNewsletterSearch: (...args: unknown[]) => mockSearch(...args),
}));

import { ToastProvider } from '../src/lib/toast';
import { AddToStackDialog } from '../src/components/stacks/AddToStackDialog';

const newsletter = { domain: 'stratechery.com', name: 'Stratechery', senderId: 'snd_1' };

/** A catalog hit shaped like the search service returns them. */
function catalogHit(over: Record<string, unknown> = {}) {
  return {
    id: 'c1',
    name: 'Big Technology',
    domain: 'bigtechnology.com',
    signupUrl: 'https://bigtechnology.com/subscribe',
    provider: 'substack',
    category: 'technology',
    description: 'Tech, unhyped',
    region: 'Global',
    subscribers: 5000,
    hot: false,
    score: 1,
    subscribed: false,
    paid: false,
    plans: [],
    ...over,
  };
}

/** The stack the server hands back after a successful add. */
function stackAfterAdd() {
  return {
    id: 's1',
    title: 'AI reads',
    items: [{ id: 'i1', domain: 'stratechery.com', name: 'Stratechery' }],
  };
}

function renderDialog(open = true, props: { category?: string } = {}) {
  const onClose = vi.fn();
  render(
    <ToastProvider>
      <AddToStackDialog
        open={open}
        onClose={onClose}
        newsletter={{ ...newsletter, ...(props.category ? { category: props.category } : {}) }}
      />
    </ToastProvider>,
  );
  return { onClose };
}

/** Fire the most recent add mutation's success handler by hand. Still needed
 *  for the *suggestions* path, which uses the callback form of `mutate`. */
function resolveLastAdd() {
  const [, handlers] = mockAdd.mock.calls.at(-1)!;
  act(() => handlers.onSuccess(stackAfterAdd()));
}

/**
 * Click a stack row and land the newsletter in it.
 *
 * The main add path `await`s `mutateAsync` — it has to, so that "both" writes
 * the publication and the edition in order — so this flushes the microtask
 * queue instead of invoking a success callback that no longer exists.
 */
async function addToFirstStack() {
  fireEvent.click(screen.getByTestId('add-to-stack-s1'));
  await act(async () => {
    await Promise.resolve();
  });
}

describe('AddToStackDialog', () => {
  beforeEach(() => {
    mockAdd.mockReset();
    // Doubles as `mutateAsync`, which the main add path awaits.
    mockAdd.mockResolvedValue(stackAfterAdd());
    mockCreate.mockClear();
    mockSearch.mockReset();
    mockSearch.mockReturnValue({ data: [], isLoading: false });
  });

  it('renders nothing when closed', () => {
    renderDialog(false);
    expect(screen.queryByTestId('add-to-stack-dialog')).not.toBeInTheDocument();
  });

  it('lists the user’s stacks and a New stack action', () => {
    renderDialog();
    expect(screen.getByTestId('add-to-stack-new')).toBeInTheDocument();
    expect(screen.getByTestId('add-to-stack-s1')).toBeInTheDocument();
    expect(screen.getByTestId('add-to-stack-s2')).toBeInTheDocument();
  });

  it('adds the newsletter to the chosen stack', () => {
    renderDialog();
    fireEvent.click(screen.getByTestId('add-to-stack-s1'));
    expect(mockAdd).toHaveBeenCalledWith({ stackId: 's1', input: newsletter });
  });
});

/**
 * The growth moment: once a newsletter lands in a stack, the dialog offers more
 * in the same category so the stack widens into a subject instead of staying a
 * single bookmark.
 */
describe('AddToStackDialog category suggestions', () => {
  beforeEach(() => {
    mockAdd.mockClear();
    mockSearch.mockReset();
    mockSearch.mockReturnValue({ data: [], isLoading: false });
  });

  it('shows nothing before anything is added', () => {
    mockSearch.mockReturnValue({ data: [catalogHit()], isLoading: false });
    renderDialog(true, { category: 'technology' });
    expect(screen.queryByTestId('stack-suggestions')).not.toBeInTheDocument();
  });

  it('suggests same-category newsletters once the add lands', async () => {
    mockSearch.mockReturnValue({ data: [catalogHit()], isLoading: false });
    renderDialog(true, { category: 'technology' });
    await addToFirstStack();

    expect(screen.getByTestId('stack-suggestions')).toBeInTheDocument();
    expect(screen.getByText('Big Technology')).toBeInTheDocument();
    expect(screen.getByText(/Go deeper on technology/)).toBeInTheDocument();
  });

  it('never suggests what the stack already holds', async () => {
    mockSearch.mockReturnValue({
      data: [catalogHit(), catalogHit({ domain: 'stratechery.com', name: 'Stratechery' })],
      isLoading: false,
    });
    renderDialog(true, { category: 'technology' });
    await addToFirstStack();

    expect(screen.getByText('Big Technology')).toBeInTheDocument();
    expect(screen.queryByText('Stratechery')).not.toBeInTheDocument();
  });

  it('adds a suggestion to the same stack the newsletter went into', async () => {
    mockSearch.mockReturnValue({ data: [catalogHit()], isLoading: false });
    renderDialog(true, { category: 'technology' });
    await addToFirstStack();
    mockAdd.mockClear();

    fireEvent.click(screen.getByTestId('stack-suggestion-add-bigtechnology.com'));

    expect(mockAdd).toHaveBeenCalledWith(
      {
        stackId: 's1',
        input: {
          domain: 'bigtechnology.com',
          name: 'Big Technology',
          description: 'Tech, unhyped',
          signupUrl: 'https://bigtechnology.com/subscribe',
          platform: 'substack',
          category: 'technology',
        },
      },
      expect.anything(),
    );
  });

  it('marks a suggestion as added instead of dropping the row', async () => {
    mockSearch.mockReturnValue({ data: [catalogHit()], isLoading: false });
    renderDialog(true, { category: 'technology' });
    await addToFirstStack();

    fireEvent.click(screen.getByTestId('stack-suggestion-add-bigtechnology.com'));
    resolveLastAdd();

    // The row stays put and flips to "Added" — scoped to the suggestions list,
    // since the stack row it went into reads "Added" too.
    const suggestions = screen.getByTestId('stack-suggestions');
    expect(within(suggestions).getByText('Big Technology')).toBeInTheDocument();
    expect(screen.queryByTestId('stack-suggestion-add-bigtechnology.com')).not.toBeInTheDocument();
    expect(within(suggestions).getByText('Added')).toBeInTheDocument();
  });

  it('stays quiet when the newsletter has no category', async () => {
    mockSearch.mockReturnValue({ data: [catalogHit()], isLoading: false });
    renderDialog();
    await addToFirstStack();
    expect(screen.queryByTestId('stack-suggestions')).not.toBeInTheDocument();
  });
});

describe('AddToStackDialog — edition or newsletter', () => {
  const edition = {
    input: { ...newsletter, issueId: 'iss_1' },
    subject: 'Untangling Guggenheim',
  };

  beforeEach(() => {
    mockAdd.mockReset();
    mockAdd.mockResolvedValue({ items: [] });
    mockSearch.mockReturnValue({ data: [], isLoading: false, isError: false });
  });

  function renderWithEdition() {
    return render(
      <ToastProvider>
        <AddToStackDialog open onClose={vi.fn()} newsletter={newsletter} edition={edition} />
      </ToastProvider>,
    );
  }

  it('offers no choice when the dialog was opened from a publication', () => {
    render(
      <ToastProvider>
        <AddToStackDialog open onClose={vi.fn()} newsletter={newsletter} />
      </ToastProvider>,
    );
    expect(screen.queryByTestId('add-to-stack-what')).toBeNull();
  });

  it('defaults to both, matching what a drag does', async () => {
    // The gesture and the menu must not disagree about what dropping a read
    // means — dragging one in adds the edition *and* its publication, so this
    // defaults the same way. A stack holds both.
    renderWithEdition();
    expect(screen.getByTestId('add-to-stack-what-both')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText(/Untangling Guggenheim.*Stratechery/)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('add-to-stack-s1'));

    // Two writes, publication first — the order they land in the stack.
    await waitFor(() => expect(mockAdd).toHaveBeenCalledTimes(2));
    const inputs = mockAdd.mock.calls.map(
      (c) => (c[0] as { input: Record<string, unknown> }).input,
    );
    expect(inputs[0]).not.toHaveProperty('issueId');
    expect(inputs[1]).toMatchObject({ issueId: 'iss_1' });
  });

  it('switches to the whole newsletter, dropping the issue id', async () => {
    renderWithEdition();

    fireEvent.click(screen.getByTestId('add-to-stack-what-newsletter'));
    fireEvent.click(screen.getByTestId('add-to-stack-s1'));

    await waitFor(() => expect(mockAdd).toHaveBeenCalledTimes(1));
    const args = mockAdd.mock.calls[0]?.[0] as { input: Record<string, unknown> };
    expect(args.input).not.toHaveProperty('issueId');
    expect(args.input).toMatchObject({ domain: 'stratechery.com' });
  });
});
