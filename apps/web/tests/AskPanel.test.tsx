import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useEffect } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import type {
  ApiClient,
  AskConversationDetail,
  AskConversationSummary,
  AskStreamEvent,
} from '@nevarro/api-client';
import { ApiProvider, createQueryClient } from '@nevarro/hooks';
import { AskProvider, useAsk } from '../src/components/ask/ask-context';
import { AskPanel } from '../src/components/ask/AskPanel';
import { readActiveAsk, writeActiveAsk } from '../src/lib/ask/active-conversation';

const USER = 'u1';

function summary(over: Partial<AskConversationSummary> & { id: string }): AskConversationSummary {
  return {
    mode: 'library',
    boundIssueId: null,
    title: null,
    createdAt: '2026-09-05T10:00:00.000Z',
    updatedAt: '2026-09-05T10:00:00.000Z',
    ...over,
  };
}

function detail(id: string, texts: string[], over: Partial<AskConversationSummary> = {}) {
  return {
    ...summary({ id, ...over }),
    messages: texts.map((content, i) => ({
      id: `${id}-m${i}`,
      role: i % 2 === 0 ? ('user' as const) : ('assistant' as const),
      content,
      citations: [],
      createdAt: '2026-09-05T10:00:00.000Z',
    })),
  } satisfies AskConversationDetail;
}

function makeClient(
  events: AskStreamEvent[] = [],
  over: Partial<Record<keyof ApiClient, unknown>> = {},
) {
  return {
    createAskConversation: vi.fn(async (input: { mode: string }) =>
      summary({ id: 'c1', ...input }),
    ),
    listAskConversations: vi.fn(async () => []),
    getAskConversation: vi.fn(async (id: string) => detail(id, [])),
    deleteAskConversation: vi.fn(async () => undefined),
    streamAskMessage: vi.fn(async function* () {
      for (const e of events) yield e;
    }),
    ...over,
  } as unknown as ApiClient;
}

function OpenOnMount() {
  const { openAsk } = useAsk();
  useEffect(() => openAsk({ mode: 'library' }), [openAsk]);
  return <AskPanel userId={USER} />;
}

function renderPanel(client: ApiClient) {
  return render(
    <MemoryRouter>
      <QueryClientProvider client={createQueryClient()}>
        <ApiProvider client={client}>
          <AskProvider>
            <OpenOnMount />
          </AskProvider>
        </ApiProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe('AskPanel', () => {
  beforeEach(() => localStorage.clear());

  it('asks a question and renders the streamed answer with a citation', async () => {
    const client = makeClient([
      {
        type: 'sources',
        citations: [
          {
            issueId: 'i1',
            subject: 'Inflation update',
            senderId: 's1',
            senderName: 'Market Notes',
            snippet: 'snip',
            kind: 'issue',
          },
        ],
        kind: 'content',
      },
      { type: 'token', text: 'Rates rose [1].' },
      { type: 'done', messageId: 'm1' },
    ]);
    renderPanel(client);

    expect(screen.getByRole('dialog', { name: /ask your newsletters/i })).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Ask a question'), 'why inflation?');
    await userEvent.click(screen.getByRole('button', { name: 'Ask' }));

    await waitFor(() => expect(screen.getByText('Rates rose [1].')).toBeInTheDocument());
    expect(screen.getByText('why inflation?')).toBeInTheDocument();
    // Citation chip renders the source (a link into the reader).
    expect(screen.getByRole('button', { name: /Inflation update/ })).toBeInTheDocument();
    expect(client.createAskConversation).toHaveBeenCalledWith({ mode: 'library' });
  });

  /**
   * A greeting retrieves nothing, so the panel has nothing to introduce. The
   * "Here's what I found" line used to render for *any* empty assistant turn,
   * which meant a greeting announced a find and then showed an empty list.
   */
  it('does not claim to have found newsletters on a turn with no citations', async () => {
    const client = makeClient([
      { type: 'sources', citations: [], kind: 'social' },
      { type: 'warming_up', message: 'Ask is warming up.' },
      { type: 'done', messageId: 'm1' },
    ]);
    renderPanel(client);

    await userEvent.type(screen.getByLabelText('Ask a question'), 'hello');
    await userEvent.click(screen.getByRole('button', { name: 'Ask' }));

    await waitFor(() => expect(screen.getByText('hello')).toBeInTheDocument());
    expect(screen.queryByText(/what I found in your newsletters/i)).not.toBeInTheDocument();
  });

  it('disables the "This issue" tab when no issue is bound', () => {
    renderPanel(makeClient([]));
    expect(screen.getByRole('tab', { name: 'This issue' })).toBeDisabled();
    expect(screen.getByRole('tab', { name: 'My library' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('remembers the conversation it started, so a reload resumes it', async () => {
    const client = makeClient([{ type: 'done', messageId: 'm1' }]);
    renderPanel(client);

    await userEvent.type(screen.getByLabelText('Ask a question'), 'why inflation?');
    await userEvent.click(screen.getByRole('button', { name: 'Ask' }));

    await waitFor(() => expect(readActiveAsk(USER, 'library')).toBe('c1'));
  });

  it('replays a saved conversation on open', async () => {
    writeActiveAsk(USER, 'library', 'c-saved');
    const client = makeClient([], {
      getAskConversation: vi.fn(async (id: string) =>
        detail(id, ['what did they say?', 'They said rates rose.']),
      ),
    });
    renderPanel(client);

    await waitFor(() => expect(screen.getByText('They said rates rose.')).toBeInTheDocument());
    expect(screen.getByText('what did they say?')).toBeInTheDocument();
    expect(client.getAskConversation).toHaveBeenCalledWith('c-saved');
  });

  it('keeps each corpus’s chat when the mode toggle moves away and back', async () => {
    writeActiveAsk(USER, 'library', 'c-lib');
    const client = makeClient([], {
      getAskConversation: vi.fn(async (id: string) => detail(id, ['library question'])),
    });
    renderPanel(client);
    await waitFor(() => expect(screen.getByText('library question')).toBeInTheDocument());

    await userEvent.click(screen.getByRole('tab', { name: 'Discover' }));
    // Discover has no saved chat — a clean slate, not the library transcript.
    await waitFor(() => expect(screen.queryByText('library question')).not.toBeInTheDocument());

    await userEvent.click(screen.getByRole('tab', { name: 'My library' }));
    await waitFor(() => expect(screen.getByText('library question')).toBeInTheDocument());
  });

  it('starts a new chat without deleting the old one', async () => {
    writeActiveAsk(USER, 'library', 'c-saved');
    const client = makeClient([], {
      getAskConversation: vi.fn(async (id: string) => detail(id, ['an older question'])),
    });
    renderPanel(client);
    await waitFor(() => expect(screen.getByText('an older question')).toBeInTheDocument());

    await userEvent.click(screen.getByTestId('ask-new-chat'));

    expect(screen.queryByText('an older question')).not.toBeInTheDocument();
    expect(readActiveAsk(USER, 'library')).toBeNull();
    // "New" is not "delete" — the old chat is still on the server.
    expect(client.deleteAskConversation).not.toHaveBeenCalled();
  });

  it('needs two clicks to delete the current chat', async () => {
    writeActiveAsk(USER, 'library', 'c-saved');
    const client = makeClient([], {
      getAskConversation: vi.fn(async (id: string) => detail(id, ['an older question'])),
    });
    renderPanel(client);
    await waitFor(() => expect(screen.getByText('an older question')).toBeInTheDocument());

    const button = screen.getByTestId('ask-delete-chat');
    await userEvent.click(button);
    // The arming click must not destroy anything.
    expect(client.deleteAskConversation).not.toHaveBeenCalled();
    expect(button).toHaveTextContent('Click again to delete');
    expect(screen.getByText('an older question')).toBeInTheDocument();

    await userEvent.click(button);
    await waitFor(() => expect(client.deleteAskConversation).toHaveBeenCalledWith('c-saved'));
    await waitFor(() => expect(screen.queryByText('an older question')).not.toBeInTheDocument());
    expect(readActiveAsk(USER, 'library')).toBeNull();
  });

  it('disarms the delete button on blur instead of staying armed', async () => {
    writeActiveAsk(USER, 'library', 'c-saved');
    renderPanel(
      makeClient([], { getAskConversation: vi.fn(async (id: string) => detail(id, ['q'])) }),
    );
    await waitFor(() => expect(screen.getByTestId('ask-delete-chat')).toBeInTheDocument());

    const button = screen.getByTestId('ask-delete-chat');
    await userEvent.click(button);
    expect(button).toHaveTextContent('Click again to delete');

    await userEvent.click(screen.getByLabelText('Ask a question'));
    expect(button).toHaveTextContent('Delete chat');
  });

  it('lists saved chats and reopens one', async () => {
    const client = makeClient([], {
      listAskConversations: vi.fn(async () => [
        summary({ id: 'c-a', title: 'Rates and inflation' }),
        summary({ id: 'c-b', title: 'Best design newsletters', mode: 'discover' }),
      ]),
      getAskConversation: vi.fn(async (id: string) => detail(id, [`transcript of ${id}`])),
    });
    renderPanel(client);

    await userEvent.click(screen.getByTestId('ask-history-toggle'));
    expect(await screen.findByText('Rates and inflation')).toBeInTheDocument();
    expect(screen.getByText('Best design newsletters')).toBeInTheDocument();

    await userEvent.click(screen.getByText('Rates and inflation'));
    await waitFor(() => expect(screen.getByText('transcript of c-a')).toBeInTheDocument());
    expect(readActiveAsk(USER, 'library')).toBe('c-a');
  });

  it('reopening a discover chat switches the mode with it', async () => {
    const client = makeClient([], {
      listAskConversations: vi.fn(async () => [
        summary({ id: 'c-b', title: 'Best design newsletters', mode: 'discover' }),
      ]),
      getAskConversation: vi.fn(async (id: string) =>
        detail(id, [`transcript of ${id}`], { mode: 'discover' }),
      ),
    });
    renderPanel(client);

    await userEvent.click(screen.getByTestId('ask-history-toggle'));
    await userEvent.click(await screen.findByText('Best design newsletters'));

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Discover' })).toHaveAttribute(
        'aria-selected',
        'true',
      ),
    );
    expect(readActiveAsk(USER, 'discover')).toBe('c-b');
    expect(readActiveAsk(USER, 'library')).toBeNull();
  });

  it('deletes from the history list, also in two clicks', async () => {
    const client = makeClient([], {
      listAskConversations: vi.fn(async () => [
        summary({ id: 'c-a', title: 'Rates and inflation' }),
      ]),
    });
    renderPanel(client);

    await userEvent.click(screen.getByTestId('ask-history-toggle'));
    const button = await screen.findByTestId('ask-history-delete-c-a');

    await userEvent.click(button);
    expect(client.deleteAskConversation).not.toHaveBeenCalled();

    await userEvent.click(button);
    await waitFor(() => expect(client.deleteAskConversation).toHaveBeenCalledWith('c-a'));
  });

  it('clears a stored pointer whose conversation no longer exists', async () => {
    writeActiveAsk(USER, 'library', 'c-gone');
    const client = makeClient([], {
      getAskConversation: vi.fn(async () => {
        throw new Error('HTTP 404');
      }),
    });
    renderPanel(client);

    // Self-heals to a fresh chat rather than 404ing on every open.
    await waitFor(() => expect(readActiveAsk(USER, 'library')).toBeNull());
    expect(await screen.findByText(/Ask across everything you subscribe to/)).toBeInTheDocument();
  });
});
