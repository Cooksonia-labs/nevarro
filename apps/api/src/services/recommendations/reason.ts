import type { Recommendation } from './hybrid-ranker.js';

/**
 * Why a newsletter is being recommended, in one short clause.
 *
 * The house pattern is that the score *components* are shared and the prose is
 * each surface's own — `taste/score-inbox.ts` has its own `reasonFor` for the
 * inbox Top pick, and `apps/web/src/components/home/DiscoverSpace.tsx` has one
 * for the Discover chips. This is the email's.
 *
 * **It is a deliberate copy of `DiscoverSpace.reasonFor`'s ladder, minus the
 * CSS tone.** The two must agree about *which* signal is the reason, so a
 * reader who meets the same newsletter in Discover and in their digest is not
 * told two different stories. They cannot share an implementation today:
 * `apps/api` does not depend on `@nevarro/api-client`, so the web cannot import
 * this. If you change the ladder here, change it there — the labels are pinned
 * by tests on both sides for exactly that reason.
 *
 * Three non-decisions, recorded so they are not re-litigated:
 *
 * - **`components.trend` is ignored**, because Discover ignores it. A
 *   `Trending now` label would be a reason the rest of the product does not
 *   have.
 * - **`editorialBlurb` is not used**, even though a human wrote it and it reads
 *   better than `Editorial pick`. It is admin-authored free text, so it would
 *   need collapsing to one line of printable text on its way into mail — and
 *   parity with Discover is the point.
 * - **Never `Popular in <Category>`.** That was the old hand-rolled digest
 *   ranker's label (`Popular in Technology`, `Popular on Nevarro`), and
 *   `Popular in your topics` is the convention that already exists.
 */
export function recommendationReason(rec: Recommendation): string {
  const { cf, content, editorial, popularity } = rec.components;

  if (rec.isEditorial || (editorial > cf && editorial > content)) return 'Editorial pick';
  // Cold-start backfill: no algorithmic or editorial signal, surfaced by
  // popularity alone.
  if (popularity > 0 && cf === 0 && editorial === 0) {
    return content > 0 ? 'Popular in your topics' : 'Popular right now';
  }
  if (content >= cf) return 'Matches your topics';
  return 'Because of what you read';
}
