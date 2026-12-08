import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Clock, LoadingState, X } from '@nevarro/ui';
import { askScopeKey, useAskChat, useDeleteAskConversation } from '@nevarro/hooks';
import type { AskConversationSummary, AskModeName } from '@nevarro/api-client';
import {
  forgetActiveAsk,
  readActiveAsk,
  writeActiveAsk,
} from '../../lib/ask/active-conversation.js';
import { ConfirmButton } from '../common/ConfirmButton.js';
import { useAsk } from './ask-context.js';
import { AskModeToggle } from './AskModeToggle.js';
import { AskMessage, AskStreamingMessage } from './AskMessage.js';
import { AskComposer } from './AskComposer.js';
import { AskHistory } from './AskHistory.js';

const PLACEHOLDER: Record<AskModeName, string> = {
  this_issue: 'Ask about this issue…',
  library: 'Ask across your newsletters…',
  discover: 'Find a newsletter about…',
};

const EMPTY_PROMPT: Record<AskModeName, string> = {
  this_issue:
    'Ask anything about the issue you’re reading — a summary, a definition, the key takeaway.',
  library:
    'Ask across everything you subscribe to — “what did anyone say about the Fed this week?”',
  discover: 'Describe what you’d like to read and I’ll surface newsletters worth subscribing to.',
};

/**
 * The slide-over chat panel. Rendered at the document root so it escapes app chrome.
 *
 * `userId` scopes the saved-chat pointer in localStorage; the dock supplies it
 * rather than the panel reaching for `useAuth`, so which account this belongs to
 * is visible at the call site.
 */
export function AskPanel({ userId }: { userId: string }) {
  const { open, mode, issueId, draft, close, setMode, openAsk } = useAsk();
  const boundIssue = mode === 'this_issue' ? (issueId ?? undefined) : undefined;
  const scopeKey = askScopeKey(mode, boundIssue);

  // Which conversation this scope is in. Read from storage on a scope change, and
  // overridden in-place by anything that changes it here (a new chat, a delete, a
  // resume from History) so the switch is synchronous — a one-render lag would
  // show the previous corpus's transcript under the new mode.
  const [override, setOverride] = useState<{ scope: string; id: string | null } | null>(null);
  const stored = useMemo(() => readActiveAsk(userId, scopeKey), [userId, scopeKey]);
  const resumeId = override && override.scope === scopeKey ? override.id : stored;

  const onConversationChange = useCallback(
    (id: string | null) => {
      writeActiveAsk(userId, scopeKey, id);
      setOverride({ scope: scopeKey, id });
    },
    [userId, scopeKey],
  );

  const chat = useAskChat({
    mode,
    ...(boundIssue ? { issueId: boundIssue } : {}),
    resumeId,
    onConversationChange,
  });
  const del = useDeleteAskConversation();
  const [view, setView] = useState<'chat' | 'history'>('chat');

  const scrollRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  // Escape closes; focus the close control on open.
  useEffect(() => {
    if (!open) return undefined;
    closeRef.current?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') close();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, close]);

  // Keep the transcript pinned to the newest content — including a transcript that
  // just arrived from the server, which should open at the last thing said.
  useEffect(() => {
    if (view !== 'chat') return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [view, chat.messages, chat.streaming]);

  /** Forget a conversation everywhere the client points at it. */
  const { conversationId: activeId, reset: resetChat } = chat;
  const dropConversation = useCallback(
    (id: string) => {
      forgetActiveAsk(userId, id);
      if (activeId === id) resetChat();
    },
    [userId, activeId, resetChat],
  );

  function resume(c: AskConversationSummary) {
    const nextScope = askScopeKey(c.mode, c.boundIssueId);
    writeActiveAsk(userId, nextScope, c.id);
    setOverride({ scope: nextScope, id: c.id });
    // `openAsk` is what every other surface uses to set mode + bound issue; going
    // through it keeps resuming a `this_issue` chat identical to opening one.
    openAsk({ mode: c.mode, issueId: c.boundIssueId });
    setView('chat');
  }

  if (!open) return null;

  const showingHistory = view === 'history';
  const hasChat = activeId !== null;
  const isEmpty = !chat.hydrating && chat.messages.length === 0 && !chat.streaming;

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex justify-end bg-black/25 backdrop-blur-sm"
      onClick={close}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Ask your newsletters"
        onClick={(e) => e.stopPropagation()}
        className="material-strong flex h-full w-full max-w-md flex-col border-l border-[color:var(--material-border)] shadow-xl sm:h-full"
      >
        <header className="flex items-center justify-between gap-3 border-b border-[color:var(--material-border)] px-4 py-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-[color:var(--n-900)]">
              {showingHistory ? 'Saved chats' : 'Ask'}
            </h2>
            <p className="truncate text-xs text-[color:var(--text-muted)]">
              {/* Both lines are short enough to survive the header's two controls
                  at 448px — the old grounding sentence truncated mid-word once a
                  second icon joined the close button. */}
              {showingHistory ? 'Reopen or delete a chat.' : 'Every answer cites its sources.'}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => setView(showingHistory ? 'chat' : 'history')}
              aria-label={showingHistory ? 'Back to chat' : 'Saved chats'}
              aria-pressed={showingHistory}
              data-testid="ask-history-toggle"
              className="rounded-md p-1 text-[color:var(--text-muted)] hover:bg-[color:var(--n-100)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)]"
            >
              {showingHistory ? <ArrowLeft size={18} /> : <Clock size={18} />}
            </button>
            <button
              ref={closeRef}
              type="button"
              onClick={close}
              aria-label="Close Ask"
              className="rounded-md p-1 text-[color:var(--text-muted)] hover:bg-[color:var(--n-100)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)]"
            >
              <X size={18} />
            </button>
          </div>
        </header>

        {!showingHistory && (
          <>
            <div className="px-4 py-2">
              <AskModeToggle mode={mode} onChange={setMode} hasIssue={Boolean(issueId)} />
            </div>

            {/* Only worth showing once there's a chat to keep or throw away. */}
            {hasChat && (
              <div className="flex items-center justify-end gap-1 px-4 pb-1">
                <button
                  type="button"
                  onClick={() => resetChat()}
                  data-testid="ask-new-chat"
                  className="rounded-md px-2 py-1 text-xs font-semibold text-[color:var(--text-muted)] hover:text-[color:var(--accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)]"
                >
                  New chat
                </button>
                <ConfirmButton
                  label="Delete chat"
                  disabled={del.isPending}
                  data-testid="ask-delete-chat"
                  onConfirm={() => {
                    if (!activeId) return;
                    del.mutate(activeId, { onSuccess: () => dropConversation(activeId) });
                  }}
                />
              </div>
            )}
          </>
        )}

        <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-2">
          {showingHistory ? (
            <AskHistory activeId={activeId} onResume={resume} onDeleted={dropConversation} />
          ) : chat.hydrating ? (
            <LoadingState ariaLabel="Loading your chat" rows={3} />
          ) : isEmpty ? (
            <div className="flex h-full flex-col items-center justify-center px-4 text-center">
              <p className="text-sm text-[color:var(--text-muted)]">{EMPTY_PROMPT[mode]}</p>
            </div>
          ) : (
            <>
              {chat.messages.map((m) => (
                <AskMessage key={m.id} message={m} onNavigate={close} />
              ))}
              {chat.streaming && (
                <AskStreamingMessage
                  text={chat.streaming.text}
                  citations={chat.streaming.citations}
                  warming={chat.streaming.warming}
                  kind={chat.streaming.kind}
                  onNavigate={close}
                />
              )}
            </>
          )}
          {!showingHistory && chat.status === 'error' && chat.error && (
            <p role="alert" className="text-sm text-[color:var(--danger)]">
              {chat.error.includes('429')
                ? 'You’ve reached today’s Ask limit. Try again tomorrow.'
                : 'Something went wrong. Please try again.'}
            </p>
          )}
        </div>

        {!showingHistory && (
          <AskComposer
            onSend={chat.send}
            disabled={chat.status === 'streaming'}
            placeholder={PLACEHOLDER[mode]}
            seed={draft}
          />
        )}
      </aside>
    </div>,
    document.body,
  );
}
