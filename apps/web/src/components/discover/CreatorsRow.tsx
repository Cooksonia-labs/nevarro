import { Link } from 'react-router-dom';
import type { EntitySearchResult } from '@nevarro/api-client';
import { LoadingState } from '@nevarro/ui';
import { Rail } from '../common/Rail';
import { creatorPath } from '../../lib/directory';
import { CreatorAvatar } from './CreatorAvatar';
import { formatReaders } from '../../lib/discover/format';

/**
 * The creators strip at the top of Discover — a horizontal, left-to-right run of
 * the people behind the catalog, ranked by combined readership.
 *
 * Horizontal because creators are a browsing surface, not a list to work through:
 * the point is to sweep past names until one lands. Newsletters sit below in a
 * grid, where comparing them side by side is what a reader actually wants.
 *
 * Selecting a creator opens **their page** (`/creator/:id`).
 *
 * This used to re-run their name as the Discover query, on the reasoning that
 * "their publications are already what the search returns, so a dedicated route
 * would be a second surface to keep in sync for no extra information". The
 * second half of that turned out to be false: `/creators/popular` already
 * returns a bio, socials, a website, recent posts and related creators for every
 * name in this row, and a search result can show none of it. The row was
 * throwing away most of what it had been handed.
 *
 * The card carries the creator's name in router state, because a creator found
 * by the live pass may not be in the persisted graph the page's `/creators/{id}`
 * lookup reads — the name is what lets that page recover.
 *
 * The scroller is the shared `Rail` primitive. This row used to hand-roll it by
 * copying `UpNextQueue`, on the reasoning that "there is no carousel primitive
 * in the codebase and this row does not justify inventing one" — true of two
 * rows, false of three. The right-edge fade this row introduced (the row leads
 * the space, so a sliced final card reads as a layout bug rather than an
 * invitation) is now the Rail's `fade` prop, and every rail gets it.
 */
export function CreatorsRow({
  creators,
  loading,
}: {
  creators: EntitySearchResult[];
  loading?: boolean;
}) {
  // No creators is not an error state worth a panel — the row simply isn't there,
  // and the newsletters below still carry the space.
  if (!loading && creators.length === 0) return null;

  const heading = (
    <h2 className="text-[13px] font-bold uppercase tracking-wide text-[color:var(--text-muted)]">
      Creators
    </h2>
  );

  return (
    <section className="mb-10">
      {loading ? (
        // The heading stays put while the cards load, so the row doesn't pop in
        // and shove the newsletters below it down the page.
        <>
          <div className="mb-4">{heading}</div>
          <LoadingState />
        </>
      ) : (
        <Rail label="Creators" heading={heading} fade>
          {creators.map((c) => (
            <li key={c.id} className="flex-none basis-[176px] snap-start">
              <Link
                to={creatorPath(c.id)}
                state={{ creatorName: c.name }}
                className="flex h-full w-full flex-col items-center gap-2.5 rounded-2xl border border-[color:var(--n-200)] bg-[color:var(--n-100)] p-4 text-center transition-shadow hover:shadow-lg"
              >
                <CreatorAvatar name={c.name} image={c.image} seed={c.id} />
                <span className="line-clamp-2 text-sm font-semibold leading-snug text-[color:var(--n-900)]">
                  {c.name}
                </span>
                {/* Clamped so a long publication name can't grow one card taller
                    than its neighbours — the row reads as a single band. */}
                <span className="line-clamp-2 text-xs leading-snug text-[color:var(--text-muted)]">
                  {subtitleFor(c)}
                </span>
              </Link>
            </li>
          ))}
        </Rail>
      )}
    </section>
  );
}

/**
 * What a creator is known for: their biggest publication, plus its readership
 * when the catalog knows it. Falls back to a plain count when a creator writes
 * several, so the line never claims a precision the data doesn't have.
 */
function subtitleFor(c: EntitySearchResult): string {
  const pubs = c.publications ?? [];
  if (pubs.length === 0) return '';
  if (pubs.length > 1) return `${pubs.length} newsletters`;
  const lead = pubs[0]!;
  const readers = lead.subscribers > 0 ? `${formatReaders(lead.subscribers)} readers` : '';
  return readers ? `${lead.name} · ${readers}` : lead.name;
}
