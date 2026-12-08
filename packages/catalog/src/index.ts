import raw from './publications.json';
import { EDITORIAL, DESCRIPTION_OVERRIDES, OPT_OUT } from './editorial.js';
import { COLLECTIONS, MIN_COLLECTION_ENTRIES, type Collection } from './collections.js';

export {
  EDITORIAL,
  DESCRIPTION_OVERRIDES,
  OPT_OUT,
  CADENCE_ABOUT_SOMETHING_ELSE,
} from './editorial.js';
export {
  COLLECTIONS,
  COLLECTION_YEAR,
  COLLECTION_REVIEW_MAX_AGE_DAYS,
  MIN_COLLECTION_ENTRIES,
  reviewIsCurrent,
  type Collection,
  type CollectionEntry,
} from './collections.js';
export type { EditorialEntry } from './editorial.js';

/**
 * The publications Nevarro publishes pages about.
 *
 * This is NOT the search service's catalog. `services/search` ranks 237 seed
 * rows plus whatever its crawler has found; this is the narrower projection we
 * are willing to make public claims from. What is missing is missing on purpose
 * — see the header of `scripts/sync-from-seed.mjs` for each omission and why.
 */
export interface Publication {
  /** Permanent URL slug, derived from the NAME. Never from the domain. */
  slug: string;
  name: string;
  /** Bare hostname, for display only. */
  domain: string;
  signupUrl: string;
  description: string;
  category: string;
  region: string;
  author?: string;
  founded?: string;
  /**
   * Measured 2026-09-01: did the signup URL resolve at all?
   *
   * False also covers `signupUrlVerdict === 'UNMEASURED'` — the crawler-found
   * rows, whose URL nobody has ever fetched. Conservative on purpose: an
   * unverified link is not a verified one, so those rows stay out of the index.
   * The two are NOT the same thing though, and `disqualifications` says which.
   */
  signupUrlResolves: boolean;
  signupUrlVerdict: string;
  /** True for a row the crawler found, as opposed to the hand-curated seed. */
  discovered?: boolean;
  /** Bare hostnames this publication cites or is cited by, from the curated graph. */
  relatedDomains: string[];
}

const PUBLICATIONS: readonly Publication[] = (raw.publications as Publication[])
  // A publisher who asked to be removed is removed HERE, at the source, rather
  // than filtered at each call site. Miss one call site and their page is still
  // linked from a category listing — which is exactly the failure they wrote in
  // about.
  .filter((p) => !(p.slug in OPT_OUT))
  .map((p) => {
    const override = DESCRIPTION_OVERRIDES[p.slug];
    return override ? { ...p, description: override.description } : p;
  });

/**
 * URLs that used to be publication pages and must now answer 410 Gone.
 *
 * Derived from OPT_OUT so it cannot drift from it. The Caddyfile needs a
 * matching entry — a removed page that still 200s is the request not being
 * honoured — and `apps/web/tests/publisher-opt-out.test.ts` fails if one is
 * missing.
 */
export const GONE_PATHS: readonly string[] = Object.keys(OPT_OUT)
  .sort()
  .map((slug) => `/newsletter/${slug}`);

/** Every publication we hold, indexable or not. */
export const publications = PUBLICATIONS;

/**
 * A category needs enough members to be worth a listing page of its own.
 *
 * Four is the threshold, and it is a floor rather than a target: a category page
 * showing one publication is a thin page that also makes the directory look
 * broken, and 18 of the 31 seed categories have three members or fewer. Those
 * publications still get their own pages; they just do not get a category page,
 * and their breadcrumb goes to the directory index instead.
 */
export const MIN_CATEGORY_MEMBERS = 4;

/**
 * Publications with a page that is allowed into a search index.
 *
 * Two conditions, both about not making a bad claim in public:
 *
 *   1. There is hand-written editorial for it. The seed description alone is a
 *      median of nine words — a page built from that is the thin content that
 *      discounts a whole domain, and there is no volume at which that becomes
 *      untrue. See `editorial.ts`.
 *   2. Its signup URL actually resolved when we measured. Publishing a page
 *      that sends people to a 404 on a publisher's own site is a broken claim
 *      about someone else's business.
 *
 * Everything else still gets a page — reachable and linked — carrying `noindex`
 * and absent from the sitemap. Built, not published and hoped for.
 */
export function isIndexable(p: Publication): boolean {
  return p.signupUrlResolves && p.slug in EDITORIAL;
}

export const indexablePublications: readonly Publication[] = PUBLICATIONS.filter(isIndexable);

/** Why a publication is not indexable, for the coverage report. Empty when it is. */
export function disqualifications(p: Publication): string[] {
  const reasons: string[] = [];
  if (p.signupUrlVerdict === 'UNMEASURED') reasons.push('signup URL not verified (crawler-found)');
  else if (!p.signupUrlResolves) reasons.push(`signup URL did not resolve (${p.signupUrlVerdict})`);
  if (!(p.slug in EDITORIAL)) reasons.push('no hand-written editorial');
  return reasons;
}

export function bySlug(slug: string): Publication | undefined {
  return PUBLICATIONS.find((p) => p.slug === slug);
}

/** `https://TLDR.tech/ai/` -> `tldr.tech/ai`. Scheme, `www.`, case and trailing slash are noise. */
function normalizeUrl(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/+$/, '');
}

/**
 * Find the publication we publish a page about, from the domain a discovery
 * result carries.
 *
 * This is the bridge between the two catalogs. The search service keys a
 * publication by its **domain**; our pages are keyed by a **slug derived from
 * the name**. Without a lookup, nothing in the authed app can link to
 * `/newsletter/:slug` — which is why, until now, nothing did.
 *
 * DOMAIN IS NOT UNIQUE, AND THAT IS THE WHOLE DIFFICULTY.
 * ──────────────────────────────────────────────────────
 * Three publications share `tldr.tech` — TLDR, TLDR AI and TLDR Web Dev — and
 * they differ only by the path on `signupUrl`. A plain `Map<domain, Publication>`
 * would resolve all three to whichever happened to be built last, so a card for
 * TLDR AI would link, confidently and wrongly, to TLDR's page.
 *
 * So an ambiguous domain is resolved by `signupUrl` first and then by name, and
 * if neither settles it this returns `undefined`. **No link is the correct
 * answer to "which of these three did you mean";** a wrong one is a claim about
 * someone else's publication.
 *
 * (`followups/catalog-id-conflates-publication-and-host.md` describes these rows
 * as carrying a URL *path* in the `domain` field. That is no longer true of the
 * synced catalog — all three now carry the bare host — so the disambiguation has
 * to come from `signupUrl`, not from the domain string.)
 */
export function byDomain(
  domain: string,
  hint?: { signupUrl?: string | undefined; name?: string | undefined },
): Publication | undefined {
  const host = normalizeUrl(domain);
  if (!host) return undefined;
  const matches = PUBLICATIONS.filter((p) => normalizeUrl(p.domain) === host);
  if (matches.length <= 1) return matches[0];

  if (hint?.signupUrl) {
    const want = normalizeUrl(hint.signupUrl);
    const exact = matches.find((p) => normalizeUrl(p.signupUrl) === want);
    if (exact) return exact;
  }
  if (hint?.name) {
    const want = hint.name.trim().toLowerCase();
    const named = matches.filter((p) => p.name.trim().toLowerCase() === want);
    if (named.length === 1) return named[0];
  }
  return undefined;
}

/**
 * `uncategorized` is not a category. It is the catalog saying it does not know,
 * and it arrived in bulk with the crawled rows — at 80 members it is the single
 * largest bucket, so it would otherwise be the biggest pill on the directory
 * index and a page titled "Uncategorized newsletters". Neither answers any
 * search, and both advertise a gap in our own data as if it were a topic.
 *
 * Those publications keep their own pages and still appear in the directory
 * listing; their breadcrumb goes to the index instead of a category.
 */
const NOT_A_CATEGORY = new Set(['uncategorized', 'other', 'general']);

/** Is this a topic, or the catalog admitting it does not know? */
export function isRealCategory(category: string): boolean {
  return !NOT_A_CATEGORY.has(category);
}

/** Categories with enough members to deserve a listing page, counted over ALL publications. */
export function listableCategories(): string[] {
  const counts = new Map<string, number>();
  for (const p of PUBLICATIONS) {
    if (NOT_A_CATEGORY.has(p.category)) continue;
    counts.set(p.category, (counts.get(p.category) ?? 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, n]) => n >= MIN_CATEGORY_MEMBERS)
    .map(([c]) => c)
    .sort();
}

/**
 * Related publications, best-first: the curated citation graph, then
 * same-category siblings, then same region.
 *
 * The citation graph (`seed_citations.json`) is the only one of the three that
 * says anything a reader could not work out from a category filter — it records
 * who actually cites whom. It only covers 31 publications, so the weaker
 * fallbacks exist to stop a page shipping with an empty "related" section,
 * which is worse than a loose one.
 */
export function relatedTo(p: Publication, limit = 5): Publication[] {
  const seen = new Set([p.slug]);
  const out: Publication[] = [];
  const take = (candidates: Publication[]) => {
    for (const c of candidates) {
      if (out.length >= limit) return;
      if (seen.has(c.slug)) continue;
      seen.add(c.slug);
      out.push(c);
    }
  };

  const stated = EDITORIAL[p.slug]?.relatedSlugs ?? [];
  take(
    stated.map((s) => PUBLICATIONS.find((c) => c.slug === s)).filter((c): c is Publication => !!c),
  );
  take(PUBLICATIONS.filter((c) => p.relatedDomains.includes(c.domain)));
  take(PUBLICATIONS.filter((c) => c.category === p.category));
  take(PUBLICATIONS.filter((c) => c.region === p.region && c.region !== 'Global'));
  return out;
}

/**
 * Collections that are publishable.
 *
 * A collection ships only when it has enough entries to be an argument rather
 * than a list, and when every entry is a publication we are actually willing to
 * index. Both conditions can fail quietly — an entry pointing at a stub, or a
 * list that shrank when an editorial entry was removed — so this filters rather
 * than trusting the file, and `publishableCollections()` is what the routes and
 * the sitemap read.
 */
export function collectionEntries(collection: Collection): Publication[] {
  return collection.entries
    .map((e) => PUBLICATIONS.find((p) => p.slug === e.slug))
    .filter((p): p is Publication => !!p && isIndexable(p));
}

export function publishableCollections(): Collection[] {
  return COLLECTIONS.filter((c) => collectionEntries(c).length >= MIN_COLLECTION_ENTRIES);
}

/** Why a collection is not published. Empty when it is. */
export function collectionShortfall(collection: Collection): string[] {
  const usable = collectionEntries(collection);
  const missing = collection.entries
    .filter((e) => !usable.some((p) => p.slug === e.slug))
    .map((e) => e.slug);
  if (usable.length >= MIN_COLLECTION_ENTRIES) return [];
  return [
    `${usable.length} usable entries, needs ${MIN_COLLECTION_ENTRIES}`,
    ...missing.map((s) => `${s} is not an indexable publication`),
  ];
}
