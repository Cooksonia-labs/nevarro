import type { AskModeName } from '@nevarro/api-client';

/** One name per corpus. Exported so the history list labels rows the same way. */
export const ASK_MODE_LABEL: Record<AskModeName, string> = {
  this_issue: 'This issue',
  library: 'My library',
  discover: 'Discover',
};

const MODES: AskModeName[] = ['this_issue', 'library', 'discover'];

/**
 * Segmented control for the three Ask corpora. "This issue" is only selectable
 * when a chat is bound to an issue (opened from the reader).
 */
export function AskModeToggle({
  mode,
  onChange,
  hasIssue,
}: {
  mode: AskModeName;
  onChange: (mode: AskModeName) => void;
  hasIssue: boolean;
}) {
  return (
    <div
      role="tablist"
      aria-label="What to ask about"
      className="flex gap-1 rounded-full bg-[color:var(--n-100)] p-0.5"
    >
      {MODES.map((id) => {
        const disabled = id === 'this_issue' && !hasIssue;
        const active = mode === id;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={disabled}
            onClick={() => onChange(id)}
            className={`flex-1 rounded-full px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)] ${
              active
                ? 'bg-[color:var(--accent)] text-[color:var(--n-50)] shadow-sm'
                : 'text-[color:var(--n-700)] enabled:hover:bg-[color:var(--n-200)] disabled:opacity-40'
            }`}
          >
            {ASK_MODE_LABEL[id]}
          </button>
        );
      })}
    </div>
  );
}
