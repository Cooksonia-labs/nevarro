import type { AddStackItemInput, NewsletterSearchResult } from '@nevarro/api-client';

/**
 * Picking the "expand your knowledge" newsletters shown while you're adding to
 * a stack. Pure so the ranking is unit-testable — the component only fetches.
 *
 * The source is the ordinary catalog search for the category term, which comes
 * back ranked by relevance + readership. On top of that we want picks that
 * genuinely *widen* the stack, so the selection is:
 *
 *   1. drop anything already in the stack (and the newsletter just added),
 *   2. keep only real matches for the category — a search for "finance" also
 *      returns adjacent hits, and a stack of finance newsletters should be
 *      widened with finance, not with whatever ranked third,
 *   3. prefer newsletters the reader has *not* already subscribed to (that's
 *      the "expand" part — recommending what they already read teaches them
 *      nothing), backfilling with subscribed ones only if there aren't enough.
 */

/** How many suggestions a surface shows. Three fits under the stack list
 *  without turning the dialog into a second discovery page. */
export const SUGGESTION_COUNT = 3;

export interface SuggestParams {
  /** Catalog results for the category query (already fetched). */
  results: NewsletterSearchResult[];
  /** The category to widen. Falsy → no suggestions at all. */
  category: string | null | undefined;
  /** Domains already in the target stack, plus the one just added. */
  excludeDomains: Iterable<string>;
  /** Cap. Defaults to {@link SUGGESTION_COUNT}. */
  limit?: number;
}

function normalize(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * Rank catalog results into the handful worth suggesting. Returns `[]` when
 * there's no category to widen or nothing new to show — callers render nothing
 * rather than an empty shell.
 */
export function suggestForCategory({
  results,
  category,
  excludeDomains,
  limit = SUGGESTION_COUNT,
}: SuggestParams): NewsletterSearchResult[] {
  const wanted = normalize(category ?? '');
  if (!wanted) return [];

  const excluded = new Set<string>();
  for (const domain of excludeDomains) excluded.add(normalize(domain));

  const seen = new Set<string>();
  const sameCategory: NewsletterSearchResult[] = [];
  for (const result of results) {
    const domain = normalize(result.domain);
    if (!domain || excluded.has(domain) || seen.has(domain)) continue;
    if (normalize(result.category) !== wanted) continue;
    seen.add(domain);
    sameCategory.push(result);
  }

  // New-to-you first; already-subscribed only backfills a short list.
  const fresh = sameCategory.filter((r) => !r.subscribed);
  const known = sameCategory.filter((r) => r.subscribed);
  return [...fresh, ...known].slice(0, limit);
}

/** Turn a catalog result into the denormalized item a stack stores. Optional
 *  fields are omitted rather than set to null so `exactOptionalPropertyTypes`
 *  stays happy and the server keeps whatever it already had. */
export function toStackItemInput(result: NewsletterSearchResult): AddStackItemInput {
  return {
    domain: result.domain,
    name: result.name,
    ...(result.description ? { description: result.description } : {}),
    ...(result.signupUrl ? { signupUrl: result.signupUrl } : {}),
    ...(result.provider ? { platform: result.provider } : {}),
    ...(result.category ? { category: result.category } : {}),
  };
}
