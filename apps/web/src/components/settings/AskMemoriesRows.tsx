/**
 * What Ask has learned about you — the reader-facing half of Ask's memory.
 *
 * Extracted rather than inlined into `SettingsSections.tsx`, which is already
 * long; `InterestsSection` and `FeedbackSection` are the precedent. Rendered
 * inside the existing Ask section rather than a second one, so the whole
 * feature reads as one thing on the page.
 *
 * There is no edit affordance. A reader can forget a fact and let Ask relearn
 * it; they cannot hand-author one, because then the list would stop being an
 * honest record of what the model was actually told.
 */
import { SettingsRow } from '@nevarro/ui';
import { useAskMemories, useClearAskMemories, useDeleteAskMemory } from '@nevarro/hooks';
import type { AskMemoryDto } from '@nevarro/api-client';
import { rowTimeLabel } from '../home/home-format.js';

/** Reader-facing label per kind. The stored enum is never shown raw. */
const KIND_LABEL: Record<AskMemoryDto['kind'], string> = {
  CONTEXT: 'About them',
  INTEREST: 'Interest',
  PREFERENCE: 'Preference',
};

function MemoryItem({ memory }: { memory: AskMemoryDto }) {
  const forget = useDeleteAskMemory();
  return (
    <li className="flex items-start justify-between gap-3 py-2">
      <div className="min-w-0">
        <p className="text-sm text-[color:var(--n-900)]">{memory.value}</p>
        <p className="mt-0.5 text-xs text-muted">
          {KIND_LABEL[memory.kind]} · {rowTimeLabel(memory.updatedAt)}
        </p>
      </div>
      <button
        type="button"
        onClick={() => forget.mutate(memory.id)}
        disabled={forget.isPending}
        className="shrink-0 rounded-lg border border-[color:var(--n-300)] px-2.5 py-1 text-xs font-medium transition-colors hover:bg-[color:var(--n-200)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)] disabled:opacity-50"
      >
        Forget
      </button>
    </li>
  );
}

/**
 * Rows for the Ask section. Returns the count row always, and the list plus
 * the forget-everything control only when there is something to show.
 */
export function AskMemoriesRows() {
  const { data: memories, isLoading } = useAskMemories();
  const clear = useClearAskMemories();
  const count = memories?.length ?? 0;

  return (
    <>
      <SettingsRow
        label="What Ask has learned"
        description="Facts Ask picked up from your conversations, used to pitch its answers. It never cites them and never uses them as sources."
        inert
      >
        <span className="text-sm font-medium tabular-nums">{isLoading ? '—' : count}</span>
      </SettingsRow>

      {count === 0 && !isLoading && (
        // One line inside the section, not the page-level EmptyState primitive:
        // an empty memory list is an ordinary state, not an empty screen.
        <p className="pt-1 text-sm text-muted">Ask hasn’t learned anything about you yet.</p>
      )}

      {count > 0 && (
        <>
          <ul className="divide-y divide-[color:var(--n-200)]">
            {memories?.map((m) => (
              <MemoryItem key={m.id} memory={m} />
            ))}
          </ul>
          <div className="pt-2">
            <button
              type="button"
              onClick={() => clear.mutate()}
              disabled={clear.isPending}
              className="rounded-lg border border-[color:var(--n-300)] px-3 py-1.5 text-sm font-medium transition-colors hover:bg-[color:var(--n-200)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)] disabled:opacity-50"
            >
              Forget everything
            </button>
          </div>
        </>
      )}
    </>
  );
}
