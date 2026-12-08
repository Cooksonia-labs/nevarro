import type { NewsletterSearchResult } from '@nevarro/api-client';

/**
 * Turning the catalog into first-run starter cards.
 *
 * **Why this exists.** The recommender ranks `newsletter_senders` — every one of
 * its legs does, editorial, algorithmic and the popular backfill alike. A brand
 * new account has no senders and no reading signal, so it returns nothing and
 * the picker falls through to three hardcoded newsletters. The user has, one
 * screen earlier, just told us what they are interested in, and we were showing
 * everybody the same three cards regardless.
 *
 * The catalog is the right source for that question and it is already reachable:
 * `useNewsletterSearch` hits the search service's `/discover`, which ranks a
 * catalog of ~560 publications by relevance and readership.
 *
 * Pure so the selection is unit-testable; the component only fetches. Mirrors
 * `lib/stacks/suggest.ts`, which does the same job for a single category — the
 * shape differs enough to be its own function (that one deepens *one* category;
 * this one has to spread across several).
 */

export interface StarterSuggestion {
  /** Passed through to the subscribe; senders dedupe by domain, so this is just a
   *  stable handle for the card (a sender id, or the domain for catalog items). */
  newsletterId: string;
  name: string;
  domain: string;
  description?: string | undefined;
  category?: string | null;
  signupUrl?: string | undefined;
}

export interface CatalogStarterParams {
  /** Catalog results for the interest query (already fetched). */
  results: NewsletterSearchResult[];
  /** The user's declared interests, in the order they are stored. */
  interests: readonly string[];
  limit?: number;
}

function normalize(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * Pick starter cards spread **across** the user's interests rather than ranked
 * strictly by score.
 *
 * The round-robin is the whole point. A single relevance sort over a query for
 * "tech ai gaming" returns tech newsletters, because tech is the broadest
 * category in the catalog by a wide margin — so a reader who picked three topics
 * would get three cards from one of them and no sign the other two were heard.
 * Taking the best remaining pick from each interest in turn keeps the first
 * screen a reflection of what they actually said.
 *
 * Returns `[]` when there is nothing to show — no interests, or the query found
 * nothing in them. Callers fall back rather than rendering an empty shell.
 */
export function pickCatalogStarters({
  results,
  interests,
  limit = 3,
}: CatalogStarterParams): StarterSuggestion[] {
  const wanted = interests.map(normalize).filter(Boolean);
  if (wanted.length === 0) return [];

  // Bucket by interest, preserving the catalog's own ranking within each.
  const byInterest = new Map<string, NewsletterSearchResult[]>(wanted.map((i) => [i, []]));
  const seen = new Set<string>();
  for (const result of results) {
    // Already-subscribed newsletters are not a discovery. On a first run this is
    // almost always empty, but the flag is on the wire and honouring it costs
    // nothing — and it stops a re-visit re-offering what the reader just added.
    if (result.subscribed) continue;
    const domain = normalize(result.domain);
    const category = normalize(result.category);
    if (!domain || seen.has(domain)) continue;
    const bucket = byInterest.get(category);
    if (!bucket) continue; // adjacent hit from a category they didn't pick
    seen.add(domain);
    bucket.push(result);
  }

  const picked: StarterSuggestion[] = [];
  for (let round = 0; picked.length < limit; round += 1) {
    let addedThisRound = false;
    for (const interest of wanted) {
      if (picked.length >= limit) break;
      const candidate = byInterest.get(interest)?.[round];
      if (!candidate) continue;
      picked.push(toStarterSuggestion(candidate));
      addedThisRound = true;
    }
    // Every bucket is exhausted — without this the loop never ends on a thin
    // catalog, which is exactly the case a new deployment has.
    if (!addedThisRound) break;
  }

  return picked;
}

/**
 * Optional fields are omitted rather than set to `undefined` so
 * `exactOptionalPropertyTypes` stays satisfied — same rule as `toStackItemInput`.
 */
function toStarterSuggestion(result: NewsletterSearchResult): StarterSuggestion {
  return {
    // The search service keys catalog subscriptions by the same id its results
    // carry, which is the domain — and that is what the subscribe path expects.
    newsletterId: result.id,
    name: result.name,
    domain: result.domain,
    ...(result.description ? { description: result.description } : {}),
    ...(result.category ? { category: result.category } : {}),
    ...(result.signupUrl ? { signupUrl: result.signupUrl } : {}),
  };
}
