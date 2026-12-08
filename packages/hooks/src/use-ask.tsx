import { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AskCitation,
  AskConversationDetail,
  AskConversationSummary,
  AskMessageDto,
  AskMemoryDto,
  AskModeName,
  AskTurnKind,
} from '@nevarro/api-client';
import { useApi } from './api-context.js';

/** The live assistant answer as it streams in. */
export interface AskStreamingState {
  text: string;
  citations: AskCitation[];
  /** Set when the key is unconfigured: a calm "answering is warming up" note. */
  warming: string | null;
  /**
   * What the server decided this turn was. Only the placeholder copy depends on
   * it — "Reading your newsletters…" is untrue when retrieval never ran.
   */
  kind: AskTurnKind;
}

export interface UseAskChat {
  conversationId: string | null;
  /** Finalized turns, oldest first. */
  messages: AskMessageDto[];
  /** The in-flight assistant answer, or null when idle. */
  streaming: AskStreamingState | null;
  status: 'idle' | 'streaming' | 'error';
  error: string | null;
  /** True while a resumed transcript is being fetched back from the server. */
  hydrating: boolean;
  send: (question: string) => Promise<void>;
  /** Abort any stream and start a fresh conversation. */
  reset: () => void;
}

export interface UseAskChatParams {
  mode: AskModeName;
  issueId?: string;
  /**
   * The conversation to resume for this `(mode, issueId)` scope — its transcript
   * is fetched back and replayed. Null starts a fresh chat.
   *
   * The caller owns where this comes from, because the hook has to stay usable on
   * React Native (no `localStorage`). On web it is read from
   * `apps/web/src/lib/ask/active-conversation.ts`.
   */
  resumeId?: string | null;
  /**
   * Fired whenever the live conversation changes — a new one is created, an old
   * one is adopted, or the chat is reset (null). Persist it so the transcript
   * survives a reload.
   */
  onConversationChange?: (id: string | null) => void;
}

const TEMP_USER_ID = () => `local-${Math.random().toString(36).slice(2)}`;

/**
 * Drives one Ask conversation: adopts `resumeId` (replaying its saved turns),
 * lazily creates a conversation on the first question, streams the answer
 * (accumulating tokens + citations), and finalizes each turn. Changing `mode` or
 * `issueId` moves to that scope's conversation. History (`useAskConversations`)
 * is invalidated when a turn completes.
 */
export function useAskChat(params: UseAskChatParams): UseAskChat {
  const { mode, issueId, onConversationChange } = params;
  const resumeId = params.resumeId ?? null;
  const api = useApi();
  const queryClient = useQueryClient();

  const [conversationId, setConversationId] = useState<string | null>(resumeId);
  const [messages, setMessages] = useState<AskMessageDto[]>([]);
  const [streaming, setStreaming] = useState<AskStreamingState | null>(null);
  const [status, setStatus] = useState<'idle' | 'streaming' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const sendingRef = useRef(false);
  const conversationIdRef = useRef<string | null>(conversationId);
  conversationIdRef.current = conversationId;

  // Kept in a ref so a caller passing an inline arrow doesn't re-run the effects
  // below on every render.
  const notifyRef = useRef(onConversationChange);
  notifyRef.current = onConversationChange;

  /**
   * Conversations whose transcript we already hold. Ids we created ourselves go in
   * at creation time — their turns are in `messages` optimistically, and refetching
   * would race the stream that is still writing them.
   */
  const hydratedRef = useRef<Set<string>>(new Set());

  const reset = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    sendingRef.current = false;
    // We are dropping this transcript from memory, so we no longer hold it —
    // coming back to the conversation later has to fetch it again.
    if (conversationIdRef.current) hydratedRef.current.delete(conversationIdRef.current);
    conversationIdRef.current = null;
    setConversationId(null);
    setMessages([]);
    setStreaming(null);
    setStatus('idle');
    setError(null);
    notifyRef.current?.(null);
  }, []);

  // A new corpus (mode), a different bound issue, or a conversation picked out of
  // history is a different conversation. The early return is load-bearing: `send`
  // notifies the caller of the id it just created, which comes straight back as
  // `resumeId`, and clearing there would wipe the turn mid-stream.
  useEffect(() => {
    const leaving = conversationIdRef.current;
    if (leaving === resumeId) return;
    abortRef.current?.abort();
    abortRef.current = null;
    sendingRef.current = false;
    // Its turns are about to be cleared, so this conversation is no longer held
    // in memory — toggling back to it must replay it from the server rather than
    // showing an empty chat that is, in fact, saved.
    if (leaving) hydratedRef.current.delete(leaving);
    conversationIdRef.current = resumeId;
    setConversationId(resumeId);
    setMessages([]);
    setStreaming(null);
    setStatus('idle');
    setError(null);
  }, [mode, issueId, resumeId]);

  // Abort an in-flight stream if the component unmounts.
  useEffect(() => () => abortRef.current?.abort(), []);

  const hydrateId =
    conversationId !== null &&
    conversationId === resumeId &&
    !hydratedRef.current.has(conversationId)
      ? conversationId
      : null;
  const hydration = useAskConversationDetail(hydrateId);
  const hydrationData = hydration.data;
  const hydrationFailed = hydration.isError;

  useEffect(() => {
    if (!hydrateId || !hydrationData || hydrationData.id !== hydrateId) return;
    hydratedRef.current.add(hydrateId);
    setMessages(hydrationData.messages);
  }, [hydrateId, hydrationData]);

  // The conversation is gone (deleted here in another tab, or on another device).
  // Marking it hydrated stops the effect re-firing; telling the caller lets a
  // stale stored id clear itself instead of 404ing on every open.
  useEffect(() => {
    if (!hydrateId || !hydrationFailed) return;
    hydratedRef.current.add(hydrateId);
    notifyRef.current?.(null);
  }, [hydrateId, hydrationFailed]);

  const send = useCallback(
    async (question: string) => {
      const trimmed = question.trim();
      if (!trimmed || sendingRef.current) return;
      sendingRef.current = true;
      setStatus('streaming');
      setError(null);

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        let convoId = conversationIdRef.current;
        if (!convoId) {
          const convo = await api.createAskConversation({ mode, ...(issueId ? { issueId } : {}) });
          convoId = convo.id;
          conversationIdRef.current = convo.id;
          // We are the source of truth for this one — never fetch it back.
          hydratedRef.current.add(convo.id);
          setConversationId(convo.id);
          notifyRef.current?.(convo.id);
        }

        setMessages((prev) => [
          ...prev,
          {
            id: TEMP_USER_ID(),
            role: 'user',
            content: trimmed,
            citations: [],
            createdAt: new Date().toISOString(),
          },
        ]);
        setStreaming({ text: '', citations: [], warming: null, kind: 'content' });

        let text = '';
        let citations: AskCitation[] = [];
        let doneId: string | null = null;
        let streamError: string | null = null;

        for await (const event of api.streamAskMessage(convoId, trimmed, controller.signal)) {
          switch (event.type) {
            case 'sources':
              citations = event.citations;
              setStreaming((s) => (s ? { ...s, citations: event.citations, kind: event.kind } : s));
              break;
            case 'token':
              text += event.text;
              setStreaming((s) => (s ? { ...s, text: s.text + event.text } : s));
              break;
            case 'warming_up':
              setStreaming((s) => (s ? { ...s, warming: event.message } : s));
              break;
            case 'error':
              streamError = event.message;
              break;
            case 'done':
              doneId = event.messageId;
              break;
          }
        }

        // Finalize the assistant turn.
        setMessages((prev) => [
          ...prev,
          {
            id: doneId ?? TEMP_USER_ID(),
            role: 'assistant',
            content: text,
            citations,
            createdAt: new Date().toISOString(),
          },
        ]);
        setStreaming(null);
        setStatus(streamError ? 'error' : 'idle');
        if (streamError) setError(streamError);
        void queryClient.invalidateQueries({ queryKey: ['ask', 'conversations'] });
      } catch (err) {
        if (controller.signal.aborted) return; // reset()/unmount — not an error
        setStreaming(null);
        setStatus('error');
        setError(err instanceof Error ? err.message : 'Something went wrong.');
      } finally {
        sendingRef.current = false;
      }
    },
    [api, mode, issueId, queryClient],
  );

  return {
    conversationId,
    messages,
    streaming,
    status,
    error,
    hydrating: hydrateId !== null && hydration.isPending,
    send,
    reset,
  };
}

/** The user's recent Ask conversations (history list). */
export function useAskConversations() {
  const api = useApi();
  return useQuery<AskConversationSummary[]>({
    queryKey: ['ask', 'conversations'],
    queryFn: () => api.listAskConversations(),
  });
}

/** One past conversation's full transcript. */
export function useAskConversationDetail(id: string | null) {
  const api = useApi();
  return useQuery<AskConversationDetail>({
    queryKey: ['ask', 'conversation', id],
    queryFn: () => api.getAskConversation(id as string),
    enabled: Boolean(id),
  });
}

/** Forget a saved conversation, server-side. Its turns go with it. */
export function useDeleteAskConversation() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deleteAskConversation(id),
    onSuccess: (_data, id) => {
      queryClient.removeQueries({ queryKey: ['ask', 'conversation', id] });
      void queryClient.invalidateQueries({ queryKey: ['ask', 'conversations'] });
    },
  });
}

/**
 * The scope key an Ask conversation belongs to. `library` and `discover` each keep
 * one running chat; a `this_issue` chat is pinned to the edition it was opened on.
 *
 * Lives here rather than in the web app so the hook and its caller can never
 * disagree about what counts as "the same conversation".
 */
export function askScopeKey(mode: AskModeName, issueId?: string | null): string {
  return mode === 'this_issue' && issueId ? `this_issue:${issueId}` : mode;
}

/**
 * Everything Ask has learned about the reader.
 *
 * Storing derived facts about a person without showing them the list would be
 * the wrong default, so this is the read half of that. There is no create or
 * update hook on purpose — see `routes/ask-memory.ts`.
 */
export function useAskMemories() {
  const api = useApi();
  return useQuery<AskMemoryDto[]>({
    queryKey: ['ask', 'memories'],
    queryFn: () => api.listAskMemories(),
  });
}

/** Forget one fact. */
export function useDeleteAskMemory() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deleteAskMemory(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['ask', 'memories'] }),
  });
}

/** Forget everything. */
export function useClearAskMemories() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.clearAskMemories(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['ask', 'memories'] }),
  });
}
