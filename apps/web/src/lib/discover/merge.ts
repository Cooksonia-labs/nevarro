import type {
  NewsletterPlan,
  NewsletterSearchResult,
  WebNewsletterResult,
} from '@nevarro/api-client';

/**
 * One discovery surface, two sources. The "Add new" panel shows curated catalog
 * newsletters (instant, richly described) and live web-search results as a single
 * seamless list: same card, one merged ranking, deduped by domain, all
 * subscribable. `DiscoverItem` is the unified shape both map onto.
 */
export type DiscoverSource = 'catalog' | 'web';

export interface DiscoverItem {
  id: string;
  name: string;
  domain: string;
  description: string;
  source: DiscoverSource;
  /** Where to finish signup (catalog signupUrl or the web result's url). */
  signupUrl: string;
  subscribed: boolean;
  /** Paid newsletters open the payment portal on subscribe (catalog-only). */
  paid: boolean;
  /** Price options for the portal (empty unless paid). */
  plans: NewsletterPlan[];
  // Catalog-only enrichment — absent for web results (rendered conditionally).
  category?: string;
  region?: string;
  subscribers?: number;
  hot?: boolean;
  /** Year the newsletter launched (its first issue), e.g. "2013". */
  founded?: string;
  /** The writer(s) behind it, e.g. "Matt Levine" — shown as "by …". */
  author?: string;
}

/**
 * How strongly an item matches the query: 4 exact · 3 prefix · 2 all tokens · 1 some · 0 none.
 *
 * Exported because the public directory search ranks the catalog package with it too
 * (`lib/directory-search.ts`). It is deliberately the ONLY name-matching predicate on the web
 * side — the search service enforces the same rule on itself with a test that fails the build
 * when a second `startswith` matcher appears in a ranking module. Two matchers means two
 * definitions of "this is the newsletter you meant", and only one of them gets fixed.
 */
export function matchTier(
  item: { name: string; domain: string; description: string },
  query: string,
): number {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const name = item.name.toLowerCase();
  const domain = item.domain.toLowerCase();
  const label = domain.split('.')[0] ?? '';
  const compact = q.replace(/\s+/g, '');
  if (name === q || label === compact || domain === compact) return 4;
  if (name.startsWith(q) || domain.startsWith(q) || label.startsWith(compact)) return 3;
  const hay = `${name} ${domain} ${item.description}`.toLowerCase();
  const tokens = q.split(/\s+/).filter(Boolean);
  if (tokens.length > 0 && tokens.every((t) => hay.includes(t))) return 2;
  if (tokens.some((t) => hay.includes(t))) return 1;
  return 0;
}

/**
 * Merge catalog + web results into one ranked, deduped list.
 *
 * Dedupe is by domain, catalog winning (curated + richer). Ranking preserves the
 * catalog's server order — each catalog item keeps a strictly-decreasing
 * positional score — while each web item is slotted into that range by how
 * strongly it matches the query: an exact web hit floats above the catalog, a
 * weak one sinks below it. The catalog's own order is never reshuffled.
 */
export function mergeDiscoverResults(
  catalog: readonly NewsletterSearchResult[],
  web: readonly WebNewsletterResult[],
  query: string,
  subscribedIds: ReadonlySet<string> = new Set(),
): DiscoverItem[] {
  const catalogItems: DiscoverItem[] = catalog.map((n) => ({
    id: n.id,
    name: n.name,
    domain: n.domain,
    description: n.description,
    source: 'catalog',
    signupUrl: n.signupUrl,
    subscribed: n.subscribed || subscribedIds.has(n.id),
    paid: n.paid,
    plans: n.plans,
    category: n.category,
    region: n.region,
    subscribers: n.subscribers,
    hot: n.hot,
    ...(n.founded ? { founded: n.founded } : {}),
    ...(n.author ? { author: n.author } : {}),
  }));

  const known = new Set(catalogItems.map((n) => n.domain));
  const webItems: DiscoverItem[] = web
    .filter((n) => !known.has(n.domain))
    .map((n) => ({
      id: n.id,
      name: n.name,
      domain: n.domain,
      description: n.description,
      source: 'web',
      signupUrl: n.url,
      subscribed: subscribedIds.has(n.id),
      paid: false,
      plans: [],
    }));

  const n = catalogItems.length;
  const scored: { item: DiscoverItem; score: number; order: number }[] = [];
  catalogItems.forEach((item, i) => scored.push({ item, score: n - i, order: i }));
  webItems.forEach((item, i) => {
    const tier = matchTier(item, query);
    const score =
      tier >= 4 ? n + 1 : tier === 3 ? n * 0.75 : tier === 2 ? n * 0.4 : tier === 1 ? n * 0.15 : -1;
    scored.push({ item, score, order: n + i });
  });

  // Higher score first; ties keep catalog (lower order) ahead of web and preserve
  // each source's incoming order.
  return scored.sort((a, b) => b.score - a.score || a.order - b.order).map((s) => s.item);
}
