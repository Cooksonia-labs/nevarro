import { CANONICAL_ORIGIN } from './config';
import type { PageMeta } from './page-meta';
import type { LocalizedCopy } from './i18n/language';
import { PRICING_META } from '../pages/marketing/pricing.copy';
import { META as LANDING_META } from '../pages/marketing/Landing';
import { META as PRIVACY_META } from '../pages/marketing/Privacy';
import { META as TERMS_META } from '../pages/marketing/Terms';
import { META as QUIZ_META } from '../pages/marketing/Quiz';
import { META as LOGIN_META } from '../pages/Login';
import { META as SIGNUP_META } from '../pages/Signup';
import { META as NOT_FOUND_META } from '../pages/NotFound';
import { isIndexable, EDITORIAL, listableCategories } from '@nevarro/catalog';
import { breadcrumbList, homeJsonLd, itemList, periodical, type JsonLd } from './structured-data';
import {
  categoryIsIndexable,
  categoryPath,
  categoryPublications,
  directoryCategories,
  directoryPath,
  directoryPublications,
  pageCount,
  publicationPath,
} from './directory';
import {
  categoryLabel,
  categoryMeta,
  directoryMeta,
  publicationMeta,
} from '../pages/directory/directory.meta';
import { publishableCollections, collectionEntries } from '@nevarro/catalog';
import { collectionMeta, collectionPath } from '../pages/directory/CollectionPage';
import { COMPARISONS, comparisonPath } from '../pages/compare/comparisons';
import { comparisonMeta } from '../pages/compare/ComparePage';

/**
 * The public routes that get pre-rendered, and the head each one claims.
 *
 * Until now "public and indexable" was asserted in three places that could not
 * see each other: a `usePageMeta(META, '/path')` call inside each page, a
 * hand-written `public/sitemap.xml`, and a hand-written `public/robots.txt`.
 * Nothing checked that they agreed, and the sitemap comment said as much — it
 * described the `usePageMeta` call sites as "the codebase's own declaration of
 * public and indexable" while being maintained entirely by hand.
 *
 * This is that declaration, as data. The pre-renderer walks it, the Caddyfile
 * test reads it to know which routes are files rather than SPA fallbacks, and
 * (next) the sitemap is generated from it.
 *
 * It deliberately re-exports each page's OWN meta object rather than restating
 * the copy. A second copy of a title is a second copy that drifts, and the
 * drift is invisible: the crawler would get one title and a human would get a
 * different one 200ms later, once `usePageMeta` ran. `tests/public-meta.test.tsx`
 * renders each page and asserts the two agree.
 */
export interface PrerenderRoute {
  /** Router path, and the request path Caddy serves this at. */
  path: string;
  /** Emitted file, relative to `dist`. Flat `.html`, not a directory — see the Caddyfile. */
  file: string;
  /** The page's own `{ en, … }` dictionary, imported, never re-typed. */
  meta: LocalizedCopy<PageMeta>;
  /**
   * Absolute canonical URL, or `null` for a page that must not claim one.
   * A 404 renders for arbitrary URLs, so it can never claim a canonical.
   */
  canonical: string | null;
  /**
   * The date this page's CONTENT last changed, `YYYY-MM-DD`, for `<lastmod>`.
   *
   * Hand-maintained, and that is the point. The two automatic options are both
   * lies. A build timestamp says every page changed on every deploy, which is
   * what makes crawlers stop trusting the field. Git mtime is no better: the
   * commit that exported `META` from these files for the pre-renderer touched
   * seven pages without altering a word of copy, so `git log -1` would have
   * stamped today onto all of them.
   *
   * A refactor is not a content change. A re-deploy is not a content change.
   * A change to how the page is BUILT is not a content change. Bump this when
   * the words a reader sees change, and leave it alone otherwise — a stale
   * lastmod costs far less than one that cries wolf.
   */
  lastmod: string;
  /**
   * Emit `<meta name="robots" content="noindex">` and keep this URL out of the
   * sitemap.
   *
   * The page is still built and still linked — a publication without
   * hand-written editorial is useful to anyone who lands on it, and it is where
   * its publisher goes to find the correction link. What it must not do is ask
   * to be indexed on the strength of a nine-word description. Hiding those
   * pages entirely would make them orphans instead, which is worse.
   *
   * `noindex` and `canonical: null` travel together: a page we are not asking
   * anyone to index has no business claiming a canonical URL either.
   */
  noindex?: boolean;
  /**
   * JSON-LD blocks emitted into `<head>` as `application/ld+json`.
   *
   * Safe under the enforcing CSP: a data block is not executed, so `script-src`
   * does not govern it. VERIFIED, not assumed — in headless Chromium against
   * the exact production policy, a lone ld+json block reported zero violations
   * while an unhashed executable inline script on the same page reported one
   * and did not run. `scripts/prerender.mjs` excludes these from its hash check
   * for that reason and repeats the evidence there.
   */
  jsonLd?: JsonLd[];
}

function canonical(path: string): string {
  return `${CANONICAL_ORIGIN}${path}`;
}

/**
 * Every public route that claims a canonical, which is this codebase's own
 * definition of "public and indexable" (the hand-written sitemap said so in a
 * comment; now it is enforced).
 *
 * Two public routes are deliberately absent:
 *
 *   `/landing`  renders the same LandingPage but canonicalises to `/`, so
 *               pre-rendering it would put two byte-identical pages with the
 *               same title on two URLs — the duplicate-content problem this
 *               whole effort exists to remove. It stays a client route.
 *   `/waitlist` public, but calls no `usePageMeta` at all, so it has no head to
 *               bake. Giving it one is a copy decision, not a build change.
 */
export const PRERENDER_ROUTES: readonly PrerenderRoute[] = [
  // 2026-09-11, the hero and title were repositioned from "a focused inbox for
  // paid newsletters" to discovery + reading. A genuine content change — the
  // words a reader sees — so this moves, unlike a refactor or a redeploy.
  { path: '/', file: 'index.html', meta: LANDING_META, canonical: canonical('/'), lastmod: '2026-09-11', jsonLd: homeJsonLd() }, // prettier-ignore
  // 2026-09-08, the meta description that promised a Pro upgrade was removed.
  { path: '/pricing', file: 'pricing.html', meta: PRICING_META, canonical: canonical('/pricing'), lastmod: '2026-09-08' }, // prettier-ignore
  // Both policy pages render their own `LAST_UPDATED` to the reader. Using any
  // other date here would have the sitemap contradict the visible page.
  { path: '/privacy', file: 'privacy.html', meta: PRIVACY_META, canonical: canonical('/privacy'), lastmod: '2026-05-30' }, // prettier-ignore
  { path: '/terms', file: 'terms.html', meta: TERMS_META, canonical: canonical('/terms'), lastmod: '2026-05-30' }, // prettier-ignore
  // 2026-08-15, 1141cd0d "show the beta mark beside the wordmark".
  { path: '/quiz', file: 'quiz.html', meta: QUIZ_META, canonical: canonical('/quiz'), lastmod: '2026-08-15' }, // prettier-ignore
  // 2026-08-30, 95ffc737 "make the extension and digest deep links land".
  { path: '/login', file: 'login.html', meta: LOGIN_META, canonical: canonical('/login'), lastmod: '2026-08-30' }, // prettier-ignore
  // 2026-08-21, b44dc358 "route every subscribe through onboarding".
  { path: '/signup', file: 'signup.html', meta: SIGNUP_META, canonical: canonical('/signup'), lastmod: '2026-08-21' }, // prettier-ignore
];

/**
 * The 404, pre-rendered separately because it is not a route anyone navigates
 * to and must NOT claim a canonical — it renders for arbitrary URLs, so a
 * canonical would tell a crawler that every mistyped path is a real page.
 * `NotFound.tsx` already calls `usePageMeta(META)` with no path for exactly
 * this reason; this mirrors it.
 */
export const NOT_FOUND_ROUTE: PrerenderRoute = {
  path: '/this-path-does-not-exist',
  file: '404.html',
  meta: NOT_FOUND_META,
  canonical: null,
  // Never appears in the sitemap; the field exists only to satisfy the type.
  lastmod: '2026-05-30',
};

/**
 * The SPA shell, kept as its own file once `/` became a pre-rendered page.
 *
 * Before this, `index.html` was both the home page and the document Caddy
 * served for every client-only route. Leaving it that way would paint the
 * marketing hero for a frame on every hard refresh of /inbox or /settings
 * before React wiped it — `main.tsx` uses `createRoot`, not `hydrateRoot`, so
 * the pre-rendered DOM is discarded rather than adopted. Two genuinely
 * different documents, so: two names.
 */
export const SHELL_FILE = 'app.html';

/**
 * The directory: one route per publication, per category, and per page of each
 * listing. Derived from the catalog rather than written out, because 237
 * publications is not a list anyone maintains by hand correctly.
 *
 * `lastmod` is the date the catalog package landed, and it is honest for the
 * same reason the static routes' dates are: it is when this content was
 * written, not when the build ran. It moves when a publication's entry
 * genuinely changes, which for now means when its editorial is written.
 */
const CATALOG_LASTMOD = '2026-09-08';

/**
 * The index pages get their own date because their own words changed on
 * 2026-09-11, when the directory grew a search box and the hero sentence was
 * rewritten around it. Bumping `CATALOG_LASTMOD` instead would have stamped that
 * day onto all 575 publication pages, none of which changed a word — the exact
 * cry-wolf `lastmod` the field's doc comment above warns about.
 */
const DIRECTORY_INDEX_LASTMOD = '2026-09-11';

export function directoryRoutes(): PrerenderRoute[] {
  const routes: PrerenderRoute[] = [];

  const all = directoryPublications();
  const indexPages = pageCount(all.length);
  for (let page = 1; page <= indexPages; page++) {
    const path = directoryPath(page);
    routes.push({
      path,
      file: `${path.replace(/^\//, '')}.html`,
      meta: directoryMeta(page, all.length),
      canonical: canonical(path),
      lastmod: DIRECTORY_INDEX_LASTMOD,
      jsonLd: [
        breadcrumbList([{ name: 'Nevarro', url: `${CANONICAL_ORIGIN}/` }, { name: 'Newsletters' }]),
      ],
    });
  }

  for (const category of directoryCategories()) {
    const members = categoryPublications(category);
    const pages = pageCount(members.length);
    const indexable = categoryIsIndexable(category);
    for (let page = 1; page <= pages; page++) {
      const path = categoryPath(category, page);
      routes.push({
        path,
        file: `${path.replace(/^\//, '')}.html`,
        meta: categoryMeta(category, page, members.length),
        canonical: indexable ? canonical(path) : null,
        lastmod: CATALOG_LASTMOD,
        ...(indexable ? {} : { noindex: true }),
        // Breadcrumbs mirror the <nav> the page renders. Deliberately no
        // ItemList: a category listing is a paginated filter, so marking the
        // whole category up as one list from a single page's slice would
        // describe something no page actually contains.
        //
        // Only when indexable. A category with no indexable members is a page
        // we have told crawlers to skip, and structured data on it describes an
        // entity to a crawler we just asked not to treat it as one.
        ...(indexable
          ? {
              jsonLd: [
                breadcrumbList([
                  { name: 'Nevarro', url: `${CANONICAL_ORIGIN}/` },
                  { name: 'Newsletters', url: canonical(directoryPath()) },
                  { name: categoryLabel(category) },
                ]),
              ],
            }
          : {}),
      });
    }
  }

  for (const p of all) {
    const path = publicationPath(p.slug);
    const indexable = isIndexable(p);
    routes.push({
      path,
      file: `${path.replace(/^\//, '')}.html`,
      meta: publicationMeta(p),
      canonical: indexable ? canonical(path) : null,
      lastmod: CATALOG_LASTMOD,
      ...(indexable ? {} : { noindex: true }),
      // Only on pages we are asking to be indexed. Structured data on a
      // noindex page describes an entity to a crawler we have just told not to
      // treat the page as one.
      ...(indexable
        ? {
            jsonLd: [
              periodical(p, EDITORIAL[p.slug]?.editorial),
              breadcrumbList([
                { name: 'Nevarro', url: `${CANONICAL_ORIGIN}/` },
                { name: 'Newsletters', url: canonical(directoryPath()) },
                ...(listableCategories().includes(p.category)
                  ? [{ name: categoryLabel(p.category), url: canonical(categoryPath(p.category)) }]
                  : []),
                { name: p.name },
              ]),
            ],
          }
        : {}),
    });
  }

  return routes;
}

/**
 * The curated lists. Only the ones that clear MIN_COLLECTION_ENTRIES are routed
 * — a "best of" headline over three entries is a claim the page has not earned,
 * and the shortfall is reported rather than quietly padded.
 */
export function collectionRoutes(): PrerenderRoute[] {
  return publishableCollections().map((c) => {
    const path = collectionPath(c.slug);
    return {
      path,
      file: `${path.replace(/^\//, '')}.html`,
      meta: collectionMeta(c, collectionEntries(c).length),
      canonical: canonical(path),
      lastmod: CATALOG_LASTMOD,
      // ItemList in the order the page renders, and every entry is a link the
      // reader can see — this describes the page rather than supplementing it.
      jsonLd: [
        itemList(
          c.heading,
          collectionEntries(c).map((p) => ({
            name: p.name,
            url: canonical(publicationPath(p.slug)),
          })),
        ),
        breadcrumbList([
          { name: 'Nevarro', url: `${CANONICAL_ORIGIN}/` },
          { name: 'Newsletters', url: canonical(directoryPath()) },
          { name: c.heading },
        ]),
      ],
    };
  });
}

/**
 * Comparison pages. Every one is hand-written and every claim on it was
 * verified against the competitor's own site on a recorded date, so there is
 * nothing to filter here — a comparison that could not be stated accurately was
 * never added to the list in the first place.
 */
export function comparisonRoutes(): PrerenderRoute[] {
  return COMPARISONS.map((c) => {
    const path = comparisonPath(c.slug);
    return {
      path,
      file: `${path.replace(/^\//, '')}.html`,
      meta: comparisonMeta(c),
      canonical: canonical(path),
      // The date the competitor's facts were checked IS the date this page's
      // content last changed. Anything else would claim freshness it lacks.
      lastmod: c.checkedOn,
      // These were the only indexable family with no structured data at all.
      //
      // BreadcrumbList and nothing else, on purpose. `ComparePage` renders a
      // real `<Breadcrumb trail={[Newsletters, heading]} />`, so this marks up
      // something a reader can see — the first rule in structured-data.ts.
      //
      // Deliberately NOT here: `FAQPage` (there is no visible FAQ on a
      // comparison), and anything from the Product/Offer family. A comparison
      // page quotes a competitor's prices and our own Pro price, and encoding
      // either as a machine-readable Offer would state a price the beta
      // contradicts and that `visibleRows` withdraws from the page after 180
      // days — structured data that outlives the copy it describes.
      jsonLd: [
        breadcrumbList([
          { name: 'Nevarro', url: `${CANONICAL_ORIGIN}/` },
          { name: 'Newsletters', url: canonical(directoryPath()) },
          { name: c.heading },
        ]),
      ],
    };
  });
}

/** Every route the build pre-renders: the hand-written public pages plus the directory. */
export const ALL_PRERENDER_ROUTES: readonly PrerenderRoute[] = [
  ...PRERENDER_ROUTES,
  ...directoryRoutes(),
  ...collectionRoutes(),
  ...comparisonRoutes(),
];

/** The paths served as real files, for anything that needs to route around them. */
export const PRERENDERED_PATHS: readonly string[] = ALL_PRERENDER_ROUTES.map((r) => r.path);

/*
 * There was a `BADGES` export here that emitted one SVG per indexable
 * publication to `dist/badge/<slug>.svg`, for publishers to embed on their own
 * sites. Deleted — an origin-served SVG built from catalog data is a
 * script-injection surface on nevarroapp.com, and the embed made every visitor
 * to a third-party site issue a request to us.
 *
 * The rule is broader than this emitter, and broader than it looks from here: a
 * later inline-SVG version needed no route and no build step at all, shipped,
 * and has also been removed. No publisher embed or link-back snippet on a
 * publication page, in any form. See the tombstone in
 * `components/directory/DirectoryBits.tsx` and the guard in
 * `tests/no-publisher-badge.test.ts`.
 */

/** Only these go in the sitemap — a `noindex` URL in a sitemap is a contradiction. */
export const SITEMAP_ROUTES: readonly PrerenderRoute[] = ALL_PRERENDER_ROUTES.filter(
  (r) => !r.noindex && r.canonical !== null,
);
