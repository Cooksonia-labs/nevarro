import { describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import type { ApiClient, AskCitation, AskStreamEvent } from '@nevarro/api-client';
import { parseAskSse } from '@nevarro/api-client';
import { ApiProvider, createQueryClient, useAskChat } from '@nevarro/hooks';

const cite: AskCitation = {
  issueId: 'i1',
  subject: 'Inflation update',
  senderId: 's1',
  senderName: 'Market Notes',
  snippet: 'snip',
  kind: 'issue',
};

function makeClient(events: AskStreamEvent[]) {
  return {
    createAskConversation: vi.fn(async (input: { mode: string }) => ({
      id: 'c1',
      mode: input.mode,
      boundIssueId: null,
      title: null,
      createdAt: '',
      updatedAt: '',
    })),
    listAskConversations: vi.fn(async () => []),
    streamAskMessage: vi.fn(async function* () {
      for (const e of events) yield e;
    }),
  } as unknown as ApiClient;
}

function wrapperFor(client: ApiClient) {
  const qc = createQueryClient();
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <ApiProvider client={client}>{children}</ApiProvider>
    </QueryClientProvider>
  );
}

describe('useAskChat', () => {
  it('creates a conversation, streams tokens, and finalizes the turn with citations', async () => {
    const client = makeClient([
      { type: 'sources', citations: [cite] },
      { type: 'token', text: 'Hello ' },
      { type: 'token', text: 'world [1].' },
      { type: 'done', messageId: 'm1' },
    ]);
    const { result } = renderHook(() => useAskChat({ mode: 'library' }), {
      wrapper: wrapperFor(client),
    });

    await act(async () => {
      await result.current.send('why inflation?');
    });

    await waitFor(() => expect(result.current.status).toBe('idle'));
    expect(result.current.conversationId).toBe('c1');
    expect(client.createAskConversation).toHaveBeenCalledWith({ mode: 'library' });

    const roles = result.current.messages.map((m) => m.role);
    expect(roles).toEqual(['user', 'assistant']);
    expect(result.current.messages[0].content).toBe('why inflation?');
    expect(result.current.messages[1]).toMatchObject({
      id: 'm1',
      content: 'Hello world [1].',
      citations: [cite],
    });
    expect(result.current.streaming).toBeNull();
  });

  it('surfaces the warming-up preview (empty answer + citations) pre-key', async () => {
    const client = makeClient([
      { type: 'sources', citations: [cite] },
      { type: 'warming_up', message: 'Ask is warming up.' },
      { type: 'done', messageId: 'm2' },
    ]);
    const { result } = renderHook(() => useAskChat({ mode: 'library' }), {
      wrapper: wrapperFor(client),
    });

    await act(async () => {
      await result.current.send('anything?');
    });

    await waitFor(() => expect(result.current.status).toBe('idle'));
    const assistant = result.current.messages[1];
    expect(assistant.content).toBe(''); // no generated answer yet
    expect(assistant.citations).toEqual([cite]);
  });

  it('ignores an empty question', async () => {
    const client = makeClient([]);
    const { result } = renderHook(() => useAskChat({ mode: 'library' }), {
      wrapper: wrapperFor(client),
    });
    await act(async () => {
      await result.current.send('   ');
    });
    expect(client.createAskConversation).not.toHaveBeenCalled();
    expect(result.current.messages).toEqual([]);
  });
});

describe('parseAskSse', () => {
  function sse(chunks: string[]): ReadableStream<Uint8Array> {
    const encoder = new TextEncoder();
    return new ReadableStream<Uint8Array>({
      start(controller) {
        for (const c of chunks) controller.enqueue(encoder.encode(c));
        controller.close();
      },
    });
  }

  it('maps named event frames to typed events and buffers across chunks', async () => {
    const body = sse([
      'event: sources\ndata: {"citations":[{"issueId":"i1"}]}\n\n',
      'event: token\nda',
      'ta: {"text":"hi"}\n\n',
      'event: done\ndata: {"messageId":"m9"}\n\n',
    ]);
    const events: AskStreamEvent[] = [];
    for await (const e of parseAskSse(body)) events.push(e);
    expect(events).toEqual([
      { type: 'sources', citations: [{ issueId: 'i1' }], kind: 'content' },
      { type: 'token', text: 'hi' },
      { type: 'done', messageId: 'm9' },
    ]);
  });
});
