import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useDraggable } from '@dnd-kit/core';
import { HomeIcons, LoadingState } from '@nevarro/ui';
import { useNewsletterSearch, useSubscriptions } from '@nevarro/hooks';
import type {
  AddStackItemInput,
  NewsletterSearchResult,
  SubscriptionListItem,
} from '@nevarro/api-client';
import { SEARCH_BASE } from '../../lib/config';
import { useDebouncedValue } from '../../lib/use-debounced-value';
import { toStackItemInput } from '../../lib/stacks/suggest';
import { NewsletterLogo } from '../inbox/NewsletterLogo';
import {
  catalogDragId,
  isStackableSender,
  stackItemInputFor,
  subscriptionDragId,
} from '../../lib/stacks/dnd';

export interface NewsletterLibraryPanelProps {
  /**
   * Domains already in the target stack. These are **removed from the list**,
   * not dimmed: the panel is a to-do list of what you could still add, and a
   * row you have already used is finished work sitting in the way.
   */
  excludeDomains?: string[];
  /**
   * Click-to-add. Drag is the affordance this panel exists for, but it must
   * never be the only one: a drag is unavailable to a keyboard-only reader
   * who does not know about the lift key, and awkward on a touch screen.
   */
  onAdd?: (input: AddStackItemInput) => void;
  /** Copy for the add button's accessible name, e.g. "Add to Morning reads". */
  addLabel?: string;
}

/**
 * The things you can put in a stack — yours, and everything else.
 *
 * Two sources, one list. **Yours** is `useSubscriptions`, the publications you
 * already read; **search** is the ordinary catalog search (`useNewsletterSearch`
 * against the Python service, the same one Discover uses), so a stack is not
 * limited to what you happen to be subscribed to already. Both produce the same
 * `AddStackItemInput` and both drag identically.
 *
 * It reads subscriptions rather than the Library space, which lists *issues*: a
 * `StackItem` has no issue column and is keyed on domain, so a stack cannot hold
 * an edition. Newsletters are what a stack is made of.
 */
export function NewsletterLibraryPanel({
  excludeDomains = [],
  onAdd,
  addLabel = 'Add to stack',
}: NewsletterLibraryPanelProps) {
  const [input, setInput] = useState('');
  const query = useDebouncedValue(input, 250).trim();
  const searching = query.length > 0;

  const subsQuery = useSubscriptions();
  const searchQuery = useNewsletterSearch(query, { baseUrl: SEARCH_BASE });

  const already = new Set(excludeDomains.map((d) => d.toLowerCase()));
  const inStack = (domain: string) => already.has(domain.toLowerCase());

  // Anything already in the stack is filtered out at the source, so it can
  // never reach a row, a drag id, or the count in the heading.
  const mine = (subsQuery.data?.subscriptions ?? []).filter(
    (s) => isStackableSender(s.senderDomain) && !inStack(s.senderDomain),
  );
  const found = (searchQuery.data ?? []).filter((r) => !inStack(r.domain));

  return (
    <section aria-labelledby="newsletter-library" data-testid="newsletter-library-panel">
      <h2
        id="newsletter-library"
        className="mb-1 text-[13px] font-bold uppercase tracking-wide text-[color:var(--text-muted)]"
      >
        Add to this stack
      </h2>
      <p className="mb-3 text-sm text-[color:var(--text-muted)]">
        Drag one across, or use the plus.
      </p>

      <div className="mb-3 flex items-center gap-2 rounded-2xl border border-[color:var(--n-300)] bg-[color:var(--n-100)] px-3 py-2 focus-within:border-[color:var(--accent)]">
        <HomeIcons.Search size={16} strokeWidth={1.8} className="text-[color:var(--text-muted)]" />
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Search every newsletter…"
          aria-label="Search every newsletter"
          data-testid="stack-panel-search"
          className="min-w-0 flex-1 bg-transparent text-sm text-[color:var(--n-900)] outline-none placeholder:text-[color:var(--text-muted)]"
        />
        {input ? (
          <button
            type="button"
            onClick={() => setInput('')}
            data-testid="stack-panel-search-clear"
            className="rounded-lg px-1.5 py-0.5 text-xs font-semibold text-[color:var(--text-muted)] hover:text-[color:var(--n-900)]"
          >
            Clear
          </button>
        ) : null}
      </div>

      {searching ? (
        <SearchResults
          query={query}
          loading={searchQuery.isLoading}
          error={searchQuery.isError}
          results={found}
          addLabel={addLabel}
          {...(onAdd ? { onAdd } : {})}
        />
      ) : (
        <YourNewsletters
          subscriptions={mine}
          loading={subsQuery.isLoading}
          everythingStacked={(subsQuery.data?.subscriptions?.length ?? 0) > 0 && mine.length === 0}
          addLabel={addLabel}
          {...(onAdd ? { onAdd } : {})}
        />
      )}
    </section>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[color:var(--text-muted)]">
      {children}
    </div>
  );
}

function YourNewsletters({
  subscriptions,
  loading,
  everythingStacked,
  onAdd,
  addLabel,
}: {
  subscriptions: SubscriptionListItem[];
  loading: boolean;
  everythingStacked: boolean;
  onAdd?: (input: AddStackItemInput) => void;
  addLabel: string;
}) {
  if (loading) return <LoadingState ariaLabel="Loading your newsletters" />;

  if (subscriptions.length === 0) {
    // Two different empty states. "You have none" and "they are all already in
    // this stack" are opposite situations and the same copy would be wrong for
    // one of them — the second is a success, and its next step is the search
    // box above, not Discover.
    return (
      <p
        data-testid="stack-panel-empty"
        className="rounded-2xl border border-dashed border-[color:var(--n-300)] px-3 py-4 text-sm text-[color:var(--text-muted)]"
      >
        {everythingStacked ? (
          'Every newsletter you read is already in this stack. Search above to add something new.'
        ) : (
          <>
            Nothing to add yet — search above, or{' '}
            <Link to="/home?space=discover" className="font-semibold underline">
              browse Discover
            </Link>
            .
          </>
        )}
      </p>
    );
  }

  return (
    <>
      <SectionLabel>Yours · {subscriptions.length}</SectionLabel>
      <ul className="flex flex-col gap-2">
        {subscriptions.map((sub) => (
          <PanelRow
            key={sub.senderId}
            dragId={subscriptionDragId(sub.senderId)}
            testId={`library-newsletter-${sub.senderId}`}
            addTestId={`library-add-${sub.senderId}`}
            name={sub.senderName}
            domain={sub.senderDomain}
            meta={sub.category ?? sub.senderDomain}
            input={stackItemInputFor(sub)}
            addLabel={addLabel}
            {...(onAdd ? { onAdd } : {})}
          />
        ))}
      </ul>
    </>
  );
}

function SearchResults({
  query,
  loading,
  error,
  results,
  onAdd,
  addLabel,
}: {
  query: string;
  loading: boolean;
  error: boolean;
  results: NewsletterSearchResult[];
  onAdd?: (input: AddStackItemInput) => void;
  addLabel: string;
}) {
  if (loading) return <LoadingState ariaLabel="Searching newsletters" />;

  if (error) {
    return (
      <p className="rounded-2xl border border-dashed border-[color:var(--n-300)] px-3 py-4 text-sm text-[color:var(--text-muted)]">
        Couldn’t search right now. Try again in a moment.
      </p>
    );
  }

  if (results.length === 0) {
    return (
      <p
        data-testid="stack-panel-no-results"
        className="rounded-2xl border border-dashed border-[color:var(--n-300)] px-3 py-4 text-sm text-[color:var(--text-muted)]"
      >
        Nothing matches “{query}” that isn’t already in this stack.
      </p>
    );
  }

  return (
    <>
      <SectionLabel>Found · {results.length}</SectionLabel>
      <ul className="flex flex-col gap-2">
        {results.map((result) => (
          <PanelRow
            key={result.id || result.domain}
            dragId={catalogDragId(result.domain)}
            testId={`catalog-newsletter-${result.domain}`}
            addTestId={`catalog-add-${result.domain}`}
            name={result.name}
            domain={result.domain}
            meta={result.category || result.domain}
            input={toStackItemInput(result)}
            addLabel={addLabel}
            {...(onAdd ? { onAdd } : {})}
          />
        ))}
      </ul>
    </>
  );
}

/** One draggable newsletter. Same row whether it came from your subscriptions
 *  or from the catalog — both end up as the same stack item. */
function PanelRow({
  dragId,
  testId,
  addTestId,
  name,
  domain,
  meta,
  input,
  onAdd,
  addLabel,
}: {
  dragId: string;
  testId: string;
  addTestId: string;
  name: string;
  domain: string;
  meta: string;
  input: AddStackItemInput;
  onAdd?: (input: AddStackItemInput) => void;
  addLabel: string;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: dragId,
    data: { input, name, domain },
  });

  return (
    <li
      ref={setNodeRef}
      data-testid={testId}
      // The dragged row stays in place and fades; a `DragOverlay` renders the
      // thing that follows the cursor. Transforming this element instead would
      // drag it out of a scrolling list and leave a hole.
      className={
        'flex items-center gap-3 rounded-2xl border border-[color:var(--n-200)] bg-[color:var(--n-100)] p-3 transition-opacity ' +
        (isDragging ? 'opacity-40' : '')
      }
    >
      <DragHandle {...attributes} {...listeners} label={`Drag ${name}`} />

      <NewsletterLogo domain={domain} name={name} size={32} />

      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold text-[color:var(--n-900)]">{name}</div>
        <div className="truncate text-xs text-[color:var(--text-muted)]">{meta}</div>
      </div>

      {onAdd ? (
        <button
          type="button"
          onClick={() => onAdd(input)}
          aria-label={`${addLabel}: ${name}`}
          data-testid={addTestId}
          className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[color:var(--text-muted)] transition-colors hover:bg-[color:var(--n-200)] hover:text-[color:var(--n-900)]"
        >
          <HomeIcons.Plus size={16} strokeWidth={2} />
        </button>
      ) : null}
    </li>
  );
}

/**
 * The six-dot grab handle.
 *
 * Drawn from `<span>`s rather than imported: the `HomeIcons` barrel is a closed,
 * governed set with no grip glyph, and "add one icon" there costs deleting one.
 * Six dots need no glyph.
 */
export function DragHandle({
  disabled,
  label,
  className = '',
  ...handleProps
}: {
  disabled?: boolean;
  label: string;
  /** Extra positioning, e.g. absolutely placing the handle on a Library row. */
  className?: string;
} & React.HTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={label}
      data-testid="drag-handle"
      className={
        'grid shrink-0 cursor-grab grid-cols-2 gap-[3px] rounded p-1.5 text-[color:var(--text-muted)] hover:bg-[color:var(--n-200)] disabled:cursor-default disabled:opacity-30 active:cursor-grabbing ' +
        className
      }
      {...handleProps}
    >
      {Array.from({ length: 6 }, (_, i) => (
        <span key={i} className="block h-[3px] w-[3px] rounded-full bg-current" aria-hidden />
      ))}
    </button>
  );
}
