import { EmptyState, ErrorState, LoadingState, NoDataIllustration } from '@nevarro/ui';
import { useAskConversations, useDeleteAskConversation } from '@nevarro/hooks';
import type { AskConversationSummary } from '@nevarro/api-client';
import { GROUP_LABEL, groupOf, type IssueGroup } from '../../lib/inbox/groups.js';
import { ConfirmButton } from '../common/ConfirmButton.js';
import { ASK_MODE_LABEL } from './AskModeToggle.js';

/**
 * Saved chats, newest first, bucketed Today / Yesterday / This week / Earlier.
 *
 * Every conversation is saved as soon as it has a turn — nothing here is an
 * explicit "save" action. Grouping reuses `lib/inbox/groups.ts` rather than
 * growing a second date helper; it already takes a bare ISO string.
 */
export function AskHistory({
  activeId,
  onResume,
  onDeleted,
}: {
  /** The conversation currently open, so the list can mark it. */
  activeId: string | null;
  onResume: (conversation: AskConversationSummary) => void;
  /** Fired after a delete lands, so the panel can clear it if it was open. */
  onDeleted: (id: string) => void;
}) {
  const query = useAskConversations();
  const del = useDeleteAskConversation();

  if (query.isPending) return <LoadingState ariaLabel="Loading saved chats" rows={4} />;

  if (query.isError) {
    return (
      <ErrorState
        title="Couldn’t load your chats"
        description="They’re still saved — this is just the list."
        cta={
          <button
            type="button"
            onClick={() => void query.refetch()}
            className="rounded-md bg-[color:var(--accent)] px-3 py-1.5 text-sm font-semibold text-[color:var(--n-50)]"
          >
            Try again
          </button>
        }
      />
    );
  }

  const conversations = query.data ?? [];
  if (conversations.length === 0) {
    return (
      <EmptyState
        variant="first-run"
        illustration={<NoDataIllustration />}
        title="No saved chats yet"
        description="Ask a question and it’s kept here — reopen it any time."
      />
    );
  }

  let lastGroup: IssueGroup | null = null;

  return (
    <ul className="space-y-1" aria-label="Saved chats">
      {conversations.map((c) => {
        const group = groupOf(c.updatedAt);
        const showHeader = group !== lastGroup;
        lastGroup = group;
        const active = c.id === activeId;
        return (
          <li key={c.id}>
            {showHeader && (
              <h3 className="px-1 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-[color:var(--text-muted)]">
                {GROUP_LABEL[group]}
              </h3>
            )}
            <div
              className={`group flex items-center gap-2 rounded-lg px-2 py-1.5 ${
                active ? 'bg-[color:var(--n-200)]' : 'hover:bg-[color:var(--n-100)]'
              }`}
            >
              <button
                type="button"
                onClick={() => onResume(c)}
                aria-current={active ? 'true' : undefined}
                className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)]"
              >
                <span className="block truncate text-sm text-[color:var(--n-900)]">
                  {c.title ?? 'New conversation'}
                </span>
                <span className="block text-xs text-[color:var(--text-muted)]">
                  {ASK_MODE_LABEL[c.mode]}
                </span>
              </button>
              <ConfirmButton
                label="Delete"
                disabled={del.isPending}
                onConfirm={() =>
                  del.mutate(c.id, {
                    onSuccess: () => onDeleted(c.id),
                  })
                }
                data-testid={`ask-history-delete-${c.id}`}
                className="shrink-0"
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
