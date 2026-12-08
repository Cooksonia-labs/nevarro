import { useMemo } from 'react';
import { HomeIcons, Skeleton } from '@nevarro/ui';
import { useNewsletterSearch } from '@nevarro/hooks';
import type { AddStackItemInput, NewsletterSearchResult } from '@nevarro/api-client';
import { SEARCH_BASE } from '../../lib/config';
import { suggestForCategory, toStackItemInput } from '../../lib/stacks/suggest';
import { NewsletterLogo } from '../inbox/NewsletterLogo';

export interface StackSuggestionsProps {
  /** Category to widen — the category of the newsletter that was just added. */
  category: string | null | undefined;
  /** Domains already in the stack (plus the one just added), so a suggestion
   *  is never something the reader already has. */
  excludeDomains: string[];
  /** Domains added from this panel, shown as "Added" instead of a button. */
  addedDomains: Set<string>;
  onAdd: (input: AddStackItemInput) => void;
  /** Name of the stack being built, for the heading. */
  stackTitle: string;
}

/**
 * "Round out this stack" — after a newsletter lands in a stack, offer a few
 * more in the same category so the stack grows into a subject the reader can
 * actually learn from, instead of a single bookmark.
 *
 * Reads the ordinary catalog search for the category term (`useNewsletterSearch`
 * against the Python search service) — no new endpoint, and the results already
 * carry every denormalized field a stack item stores. Ranking lives in
 * `lib/stacks/suggest.ts`; this component only fetches and renders.
 *
 * Renders nothing when there's no category, the search is still cold, or
 * nothing survives the filter — an empty "recommended" shell is worse than no
 * section at all.
 */
export function StackSuggestions({
  category,
  excludeDomains,
  addedDomains,
  onAdd,
  stackTitle,
}: StackSuggestionsProps) {
  const term = (category ?? '').trim();
  const query = useNewsletterSearch(term, { baseUrl: SEARCH_BASE });

  // Deliberately NOT excluding `addedDomains`: a row added from this panel stays
  // put and flips to "Added". Dropping it would make the list jump out from
  // under the tap and leave the reader unsure the add landed.
  const picks = useMemo(
    () => suggestForCategory({ results: query.data ?? [], category: term, excludeDomains }),
    [query.data, term, excludeDomains],
  );

  if (!term) return null;

  if (query.isLoading) {
    return (
      <section className="mt-5 border-t border-[color:var(--n-200)] pt-4">
        <SuggestionsHeading category={term} stackTitle={stackTitle} />
        <div className="mt-3">
          <Skeleton />
        </div>
      </section>
    );
  }

  if (picks.length === 0) return null;

  return (
    <section className="mt-5 border-t border-[color:var(--n-200)] pt-4">
      <SuggestionsHeading category={term} stackTitle={stackTitle} />
      <ul className="mt-3 flex flex-col gap-1.5" data-testid="stack-suggestions">
        {picks.map((result) => (
          <SuggestionRow
            key={result.domain}
            result={result}
            added={addedDomains.has(result.domain.toLowerCase())}
            onAdd={() => onAdd(toStackItemInput(result))}
          />
        ))}
      </ul>
    </section>
  );
}

function SuggestionsHeading({ category, stackTitle }: { category: string; stackTitle: string }) {
  return (
    <>
      <h3 className="text-sm font-semibold text-[color:var(--n-900)]">Go deeper on {category}</h3>
      <p className="mt-0.5 text-xs text-[color:var(--text-muted)]">
        Reads that widen “{stackTitle}” beyond what you already follow.
      </p>
    </>
  );
}

function SuggestionRow({
  result,
  added,
  onAdd,
}: {
  result: NewsletterSearchResult;
  added: boolean;
  onAdd: () => void;
}) {
  return (
    <li className="flex items-center gap-3 rounded-xl border border-[color:var(--n-200)] bg-[color:var(--n-100)] px-2.5 py-2">
      <NewsletterLogo domain={result.domain} name={result.name} size={32} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold text-[color:var(--n-900)]">
          {result.name}
        </div>
        {result.description ? (
          <div className="truncate text-xs text-[color:var(--text-muted)]">
            {result.description}
          </div>
        ) : null}
      </div>
      {added ? (
        <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-[color:var(--success)]">
          <HomeIcons.Check size={15} strokeWidth={2.2} />
          Added
        </span>
      ) : (
        <button
          type="button"
          onClick={onAdd}
          data-testid={`stack-suggestion-add-${result.domain}`}
          aria-label={`Add ${result.name} to this stack`}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[color:var(--n-300)] px-2.5 py-1.5 text-xs font-semibold text-[color:var(--n-700)] transition-colors hover:bg-[color:var(--n-200)] hover:text-[color:var(--n-900)]"
        >
          <HomeIcons.Plus size={14} strokeWidth={2} />
          Add
        </button>
      )}
    </li>
  );
}
