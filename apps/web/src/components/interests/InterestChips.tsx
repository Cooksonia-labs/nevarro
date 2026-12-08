import { INTEREST_TOPICS } from '@nevarro/api-client';

/**
 * The shared topic chip grid used by both the onboarding interest picker and the
 * Settings "Interests" editor. Presentational: the parent owns the selected set
 * and toggling. Selected chips use the theme-flipping on-accent token so the
 * label stays AA-legible in light and dark.
 */
export function InterestChips({
  selected,
  onToggle,
  className,
}: {
  selected: Set<string>;
  onToggle: (id: string) => void;
  /** Extra classes for the list (e.g. `justify-center` in onboarding). */
  className?: string;
}) {
  return (
    <ul className={`flex flex-wrap gap-2.5 ${className ?? ''}`}>
      {INTEREST_TOPICS.map((topic) => {
        const on = selected.has(topic.id);
        return (
          <li key={topic.id}>
            <button
              type="button"
              aria-pressed={on}
              onClick={() => onToggle(topic.id)}
              className={[
                'inline-flex items-center rounded-full border px-4 py-2.5 text-sm font-semibold transition-colors',
                on
                  ? 'border-transparent bg-[color:var(--accent)] text-[color:var(--n-50)]'
                  : 'border-[color:var(--n-300)] text-[color:var(--n-800)] hover:bg-[color:var(--n-100)]',
              ].join(' ')}
            >
              {topic.label}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
