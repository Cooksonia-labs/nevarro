import {
  publications,
  indexablePublications,
  isIndexable,
  listableCategories,
  type Publication,
} from '@nevarro/catalog';

/**
 * URL shapes and pagination for the newsletter directory, in one place because
 * four things have to agree about them: the router, the pre-render table, the
 * sitemap, and the links the pages render. A directory whose URLs are built
 * ad-hoc in four files is a directory that eventually links to a page it does
 * not serve.
 *
 *   /newsletters                      index, page 1
 *   /newsletters/page/2               index, page 2+
 *   /newsletters/ai                   category, page 1
 *   /newsletters/ai/page/2            category, page 2+
 *   /newsletter/stratechery           one publication
 *
 * `page` is a static segment rather than a query string on purpose: a
 * pre-rendered page has to be a file, and a file cannot have a `?` in its name.
 * It sits before the number rather than after the category so that
 * `/newsletters/page/2` is three segments and `/newsletters/:category` is two —
 * they cannot collide, and no category is ever mistaken for a page number.
 */

/** Matches the 24-per-page the authed SourcesGrid already uses. */
export const PAGE_SIZE = 24;

export const DIRECTORY_ROOT = '/newsletters';

export function directoryPath(page = 1): string {
  return page <= 1 ? DIRECTORY_ROOT : `${DIRECTORY_ROOT}/page/${page}`;
}

export function categoryPath(category: string, page = 1): string {
  const base = `${DIRECTORY_ROOT}/${category}`;
  return page <= 1 ? base : `${base}/page/${page}`;
}

export function publicationPath(slug: string): string {
  return `/newsletter/${slug}`;
}

/**
 * A creator page, keyed by the search service's creator id (a slug of the
 * canonical name — `services/search/app/entities.py::slugify`).
 *
 * Singular `/creator/`, matching `/newsletter/:slug`, and deliberately **not**
 * under `/newsletters/`: that prefix is the public, pre-rendered directory, and
 * this page is authed and client-only (its data is a live `SEARCH_BASE` fetch,
 * which the pre-renderer forbids). Keeping it out of the prefix keeps the
 * sitemap and the SPA-fallback rules from having to special-case it.
 */
export function creatorPath(id: string): string {
  return `/creator/${encodeURIComponent(id)}`;
}

export function pageCount(total: number): number {
  return Math.max(1, Math.ceil(total / PAGE_SIZE));
}

export function paginate<T>(items: readonly T[], page: number): T[] {
  const start = (Math.max(1, page) - 1) * PAGE_SIZE;
  return items.slice(start, start + PAGE_SIZE);
}

/**
 * The directory index lists EVERY publication, not only the indexable ones.
 *
 * A publication without hand-written editorial still gets a page — it is
 * useful to anyone who lands on it, and it is where a publisher goes to find
 * the correction link. What it does not get is a place in the sitemap or a
 * missing `noindex`. Hiding those pages from the index instead would make them
 * orphans: reachable by URL, linked from nowhere, which is worse for everyone
 * including us.
 */
export function directoryPublications(): readonly Publication[] {
  return [...publications].sort((a, b) => a.name.localeCompare(b.name));
}

export function categoryPublications(category: string): Publication[] {
  return directoryPublications().filter((p) => p.category === category);
}

/** Categories that get a listing page — see MIN_CATEGORY_MEMBERS in the catalog. */
export function directoryCategories(): string[] {
  return listableCategories();
}

/**
 * A category page is indexable only if it has at least one indexable
 * publication on it. A page whose every entry is `noindex` is a list of pages
 * we are telling crawlers not to read, which is not worth indexing either.
 */
export function categoryIsIndexable(category: string): boolean {
  return categoryPublications(category).some(isIndexable);
}

export { isIndexable, indexablePublications };
export type { Publication };
