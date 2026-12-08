import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Search, Skeleton } from '@nevarro/ui';
import type { NewsletterSearchResult } from '@nevarro/api-client';
import { usePublicNewsletterSearch } from '@nevarro/hooks';
import { SEARCH_BASE } from '../../lib/config';
import { useDebouncedValue } from '../../lib/use-debounced-value';
import { combineResults } from '../../lib/directory-search';
import { DIRECTORY_ROOT, PAGE_SIZE } from '../../lib/directory';
import { formatReaders } from '../../lib/discover/format';
import { storePendingSubscribe } from '../../lib/discover/pending-subscribe';
import { NewsletterLogo } from '../inbox/NewsletterLogo';
import { PublicationGrid } from './DirectoryBits';

/**
 * Public search over the directory — no account, no session.
 *
 * The state is `?q=` on `/newsletters` rather than a route of its own, because a
 * pre-rendered page is a FILE and a file cannot have a `?` in its name (the same
 * constraint that made pagination a `/page/2` segment; see `lib/directory.ts`).
 * Caddy's `try_files {path}.html {path}` ignores the query string, so
 * `/newsletters?q=climate` serves the same `newsletters.html` and this reads the
 * param on hydration. `/newsletters` keeps its self-referencing canonical, which
 * is what tells a crawler that every `?q=` URL is that one page.
 *
 * Nothing fetches until someone types: `usePublicNewsletterSearch` is
 * `enabled` only on a non-empty query, so the build's `renderToString` — which
 * throws on any network call — renders this as an empty form, and the page stays
 * static for the Lighthouse and axe gates that run without the search service.
 *
 * The result rows below deliberately do NOT reuse `TrySearch`'s: that component
 * carries the landing page's 20-locale copy dictionary, and the directory is
 * English-only on purpose (see `directory.meta.ts`). Sharing it would mean
 * dragging one surface's translation model onto another that rejects it.
 */

/**
 * Two of the directory's own pages' worth. Tied to `PAGE_SIZE` rather than
 * written as a number so it moves with the grid it renders into; "ai" matches
 * 169 publications and painting all of them is a scroll nobody reads.
 */
const RESULT_CAP = PAGE_SIZE * 2;

export function DirectorySearchBox({ query, live = false }: { query: string; live?: boolean }) {
  const [input, setInput] = useState(query);
  const navigate = useNavigate();
  const debounced = useDebouncedValue(input, 200);

  // The URL is the source of truth, so a Back out of a search (or a pasted link)
  // has to reach the field. Without this the box keeps stale text over results
  // that no longer match it.
  useEffect(() => setInput(query), [query]);

  // `replace` so refining a query does not bury the page under one history entry
  // per keystroke — Back should leave the search, not walk it backwards.
  useEffect(() => {
    if (!live) return;
    const next = debounced.trim();
    if (next === query) return;
    navigate(next ? `${DIRECTORY_ROOT}?q=${encodeURIComponent(next)}` : DIRECTORY_ROOT, {
      replace: true,
    });
  }, [live, debounced, query, navigate]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const next = input.trim();
    navigate(next ? `${DIRECTORY_ROOT}?q=${encodeURIComponent(next)}` : DIRECTORY_ROOT);
  };

  return (
    <form role="search" onSubmit={submit} className="mt-7 flex max-w-2xl gap-2">
      <div className="relative flex-1">
        <Search
          aria-hidden
          className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[color:var(--text-muted)]"
        />
        <input
          type="search"
          name="q"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Search newsletters — a topic, a name, a writer"
          aria-label="Search newsletters"
          data-testid="directory-search-input"
          className="min-h-[44px] w-full rounded-full border border-[color:var(--n-300)] bg-[color:var(--n-50)] py-3 pl-11 pr-5 text-base shadow-sm outline-none transition-colors focus-visible:border-[color:var(--accent)]"
        />
      </div>
      <button
        type="submit"
        className="min-h-[44px] shrink-0 rounded-full bg-[color:var(--accent)] px-6 text-sm font-medium text-[color:var(--n-50)] transition-opacity hover:opacity-90"
      >
        Search
      </button>
    </form>
  );
}

export function DirectorySearchResults({ query }: { query: string }) {
  const { data, isLoading, isError } = usePublicNewsletterSearch(query, { baseUrl: SEARCH_BASE });

  const { local, remote } = useMemo(
    () => combineResults(query, data?.results ?? []),
    [query, data],
  );

  // An empty list is honestly "nothing matches" only when the engine actually
  // ran. When it errored, timed out or rate-limited us we have nothing to say
  // about what exists beyond the catalog — and saying "no newsletters" would be
  // a claim we did not check. The local leg always ran, so this only matters
  // when it found nothing either.
  const engineFailed = isError || (data?.liveStatus ?? 'ok') !== 'ok';
  const shown = local.slice(0, RESULT_CAP);
  const nothing = local.length === 0 && remote.length === 0;

  return (
    <section aria-live="polite" aria-label="Search results" className="mt-8">
      <p className="text-sm text-[color:var(--text-muted)]">
        {nothing && isLoading ? (
          'Searching…'
        ) : (
          <>
            {local.length + remote.length}{' '}
            {local.length + remote.length === 1 ? 'result' : 'results'} for{' '}
            <span className="font-medium text-[color:var(--n-900)]">{query}</span>
            {local.length > RESULT_CAP ? ` — showing the first ${RESULT_CAP}` : ''}
          </>
        )}
        <span aria-hidden> · </span>
        <Link to={DIRECTORY_ROOT} className="underline">
          Clear
        </Link>
      </p>

      {shown.length > 0 ? <PublicationGrid publications={shown} /> : null}

      {remote.length > 0 ? (
        <section className="mt-12 border-t border-[color:var(--n-200)] pt-8">
          <h2 className="text-lg font-semibold text-[color:var(--n-900)]">
            Also found, not in the directory yet
          </h2>
          <p className="mt-1.5 text-sm text-[color:var(--text-muted)]">
            These have no page here — Nevarro can still deliver them to your inbox.
          </p>
          <ul className="mt-5 space-y-2" data-testid="directory-search-remote">
            {remote.map((item) => (
              <RemoteResultRow key={item.id} item={item} />
            ))}
          </ul>
        </section>
      ) : null}

      {nothing && !isLoading ? (
        <p
          className="mt-6 rounded-xl border border-[color:var(--n-200)] bg-[color:var(--n-100)] px-5 py-8 text-center text-sm text-[color:var(--n-900)]"
          data-testid="directory-search-empty"
        >
          {engineFailed
            ? 'Nothing in the directory matches that, and the wider search is not responding right now. Try again in a moment, or browse by category.'
            : 'Nothing matches that. Try a broader word — a topic, a publication name, or the person who writes it.'}
        </p>
      ) : null}

      {isLoading && !nothing ? (
        <div className="mt-6 space-y-2" role="status" aria-label="Searching the wider index">
          {Array.from({ length: 2 }).map((_, i) => (
            <Skeleton key={i} height={72} />
          ))}
        </div>
      ) : null}
    </section>
  );
}

/**
 * A result the directory has no page for. It links nowhere on this site, so the
 * action is the one the landing demo already uses: stash the intent and finish
 * at signup, where the subscription is actually created.
 */
function RemoteResultRow({ item }: { item: NewsletterSearchResult }) {
  const navigate = useNavigate();
  const readers = item.subscribers ?? 0;

  const subscribe = () => {
    storePendingSubscribe({
      id: item.id,
      name: item.name,
      domain: item.domain,
      signupUrl: item.signupUrl,
      category: item.category ?? null,
    });
    navigate(`/signup?subscribe=${encodeURIComponent(item.id)}`);
  };

  return (
    <li className="flex items-center gap-3 rounded-xl border border-[color:var(--n-200)] bg-[color:var(--n-50)] p-3 shadow-sm">
      <NewsletterLogo domain={item.domain} name={item.name} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-[color:var(--n-900)]">{item.name}</p>
        {item.description ? (
          <p className="mt-0.5 line-clamp-1 text-xs text-[color:var(--text-muted)]">
            {item.description}
          </p>
        ) : null}
        <p className="mt-0.5 text-[11px] text-[color:var(--text-muted)]">
          {item.author ? (
            <>
              <span className="font-medium text-[color:var(--n-700)]">by {item.author}</span>
              <span aria-hidden> · </span>
            </>
          ) : null}
          {readers > 0 ? (
            <>
              <span className="font-medium text-[color:var(--n-700)]">
                {formatReaders(readers)} readers
              </span>
              <span aria-hidden> · </span>
            </>
          ) : null}
          <span>{item.domain}</span>
        </p>
      </div>
      <button
        type="button"
        onClick={subscribe}
        data-testid={`directory-subscribe-${item.id}`}
        className="min-h-[44px] shrink-0 rounded-full bg-[color:var(--accent)] px-4 text-sm font-medium text-[color:var(--n-50)] transition-opacity hover:opacity-90"
      >
        Subscribe
      </button>
    </li>
  );
}
