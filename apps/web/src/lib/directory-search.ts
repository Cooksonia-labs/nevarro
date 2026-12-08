import { isRealCategory } from '@nevarro/catalog';
import type { NewsletterSearchResult } from '@nevarro/api-client';
import { directoryPublications, type Publication } from './directory';
import { matchTier } from './discover/merge';
import { categoryLabel } from '../pages/directory/directory.meta';

/**
 * Search over the newsletter directory, for anyone — no account, no session.
 *
 * TWO LEGS, AND THE ORDER MATTERS.
 *
 * The catalog package is already in the bundle (the directory pages render from
 * it), so matching all of it here costs no bytes and no network: results are on
 * screen before a request could have left the tab. Every hit is a publication we
 * publish a page for, so it links to `/newsletter/<slug>` rather than off-site.
 * That leg answers even when the search service is cold, down, or has
 * rate-limited the visitor — which matters more here than on the landing demo,
 * because this page is what a stranger arrives at from a search result.
 *
 * The search service's `/discover/public` is the second leg, and it is the
 * better ranker: BM25 + embeddings + PageRank authority, plus a live Substack
 * blend. Its catalog is a superset — the same seed rows plus crawler finds — so
 * `combineResults` sorts its answers into two piles: the ones we have a page
 * for (promoted into the local list, which is how a semantic match we could not
 * make literally still lands as a proper directory card) and the ones we do not
 * (rendered separately, linking out, because we have nothing of our own to show).
 *
 * Ranking is `matchTier` from `discover/merge` — the ONE name matcher on the web
 * side — scaled so the tier dominates, with author and category as tiebreakers.
 * The tier is worth 10 so a publication whose NAME the query matches always
 * outranks one that merely sits in the matching category.
 */

const TIER_WEIGHT = 10;

/** The whole catalog, indexed by bare hostname, for reconciling engine results. */
const BY_DOMAIN: ReadonlyMap<string, Publication> = new Map(
  directoryPublications().map((p) => [p.domain.toLowerCase(), p]),
);

/**
 * `matchTier` reads name, domain and description. The author is neither, and
 * "ben thompson" is a thing people search for — so score it explicitly.
 */
function authorBoost(p: Publication, q: string, tokens: readonly string[]): number {
  const author = p.author?.toLowerCase();
  if (!author) return 0;
  if (author === q || author.startsWith(q)) return 6;
  if (tokens.length > 0 && tokens.every((t) => author.includes(t))) return 3;
  return 0;
}

/**
 * A "crypto" search should reach the crypto category, including the entries
 * whose own description never says the word. `uncategorized`/`other`/`general`
 * are excluded via `isRealCategory` — matching them would answer one query with
 * eighty rows that share nothing but a gap in our data.
 */
function categoryBoost(p: Publication, q: string): number {
  if (!isRealCategory(p.category)) return 0;
  const slug = p.category.toLowerCase();
  const label = categoryLabel(p.category).toLowerCase();
  if (slug === q || label === q) return 4;
  if (slug.startsWith(q) || label.startsWith(q)) return 2;
  return 0;
}

/**
 * TIER 1 IS NOT A MATCH HERE, and that is the whole of this function.
 *
 * `matchTier` earns its tier 1 — "some of the query's words appeared somewhere"
 * — in `mergeDiscoverResults`, where it only decides where a web result SLOTS
 * INTO a list the catalog already ranked. A weak tier sinks the row; it never
 * admits one.
 *
 * Used as an inclusion test it means something else entirely. Searching
 * "A Byte of Coding Newsletter" tokenizes to five words, one of which is "a",
 * and "a" appears in almost every description in the catalog — so tier 1
 * returned 573 of 575 publications, ranked by nothing, under a headline that
 * said "573 results". Requiring tier 2 is the AND a search box is expected to
 * do: every word you typed has to appear somewhere.
 *
 * Author and category are added on top rather than gated, because those are the
 * two things `matchTier` cannot see — a publication written by the person you
 * named is a match even when its own text never says so.
 */
function score(p: Publication, q: string, tokens: readonly string[]): number {
  const tier = matchTier(p, q);
  const base = tier >= 2 ? tier * TIER_WEIGHT : 0;
  return base + authorBoost(p, q, tokens) + categoryBoost(p, q);
}

/**
 * Rank the whole catalog against a query. Returns every match, unpaginated —
 * the caller decides how many to paint.
 *
 * `pool` exists so the ranking rules can be tested against a handful of rows
 * built to exercise them, rather than against 575 real publications whose text
 * changes whenever someone runs the catalog sync. Nothing in the app passes it;
 * `tests/directory-search.test.ts` therefore also searches with the default pool
 * and expects a real publication back, so an injected fixture can never be the
 * only thing the suite proves.
 */
export function searchPublications(
  query: string,
  pool: readonly Publication[] = directoryPublications(),
): Publication[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const tokens = q.split(/\s+/).filter(Boolean);

  return pool
    .map((p) => ({ p, s: score(p, q, tokens) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.p.name.localeCompare(b.p.name))
    .map((x) => x.p);
}

export interface DirectoryHits {
  /** Catalog publications, ranked. Each has a page on this site. */
  local: Publication[];
  /** Engine results with no catalog entry — nothing of ours to link to. */
  remote: NewsletterSearchResult[];
}

/**
 * Fold the engine's answers into the local ranking.
 *
 * Dedupe is by bare hostname against the WHOLE catalog rather than against the
 * local hits, because the interesting case is a publication we publish that our
 * literal matcher missed: dropping it into `remote` would send a reader off-site
 * to a newsletter whose directory page is two clicks away.
 */
export function combineResults(
  query: string,
  remote: readonly NewsletterSearchResult[] = [],
): DirectoryHits {
  const local = searchPublications(query);
  const seen = new Set(local.map((p) => p.slug));
  const unmatched: NewsletterSearchResult[] = [];

  for (const r of remote) {
    const known = BY_DOMAIN.get(r.domain.toLowerCase());
    if (!known) {
      unmatched.push(r);
      continue;
    }
    // Below the literal hits, in the engine's own order — it ranked them.
    if (!seen.has(known.slug)) {
      seen.add(known.slug);
      local.push(known);
    }
  }

  return { local, remote: unmatched };
}
