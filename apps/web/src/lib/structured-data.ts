import { CANONICAL_ORIGIN } from './config';
import { PAYWALL } from './paywall';
import type { Publication } from '@nevarro/catalog';
import { SECTIONS_COPY } from '../pages/marketing/sections.copy';
import { OPEN_SOURCE_COPY } from '../pages/marketing/open-source.copy';
import { visibleFaqItems } from '../pages/marketing/sections.tsx';

/**
 * JSON-LD for the public pages.
 *
 * TWO RULES, and everything here follows from them.
 *
 * 1. NEVER MARK UP WHAT IS NOT ON THE PAGE. Structured data that describes
 *    content a reader cannot see is a guidelines violation, and it is also just
 *    lying to a machine. The FAQ block below is built from `visibleFaqItems`,
 *    the same function the component renders from, precisely because the naive
 *    version would have published a monthly price to search engines while the
 *    visible page said everything is free.
 *
 * 2. NEVER EMIT `AggregateRating`, `Review`, `ratingValue` OR `reviewCount`.
 *    This product has no ratings and no reviews of anything, least of all of
 *    other people's newsletters. Rich-result stars are the single most tempting
 *    thing in this file and the single most dishonest. `tests/structured-data`
 *    fails on the string.
 *
 * ON THE CSP: these are `<script type="application/ld+json">` blocks and the
 * Caddyfile ships an ENFORCING `script-src` with no `unsafe-inline`. That is
 * safe, and it was verified rather than assumed — a page served under the exact
 * production policy in headless Chromium reported ZERO violations for a lone
 * ld+json block, while an unhashed executable inline script on the same page
 * reported one and did not run. A data block is not executed, so `script-src`
 * does not govern it. `scripts/prerender.mjs` excludes these from its hash
 * check for the same reason, and says so.
 */

const ORG_ID = `${CANONICAL_ORIGIN}/#organization`;
const SITE_ID = `${CANONICAL_ORIGIN}/#website`;

export type JsonLd = Record<string, unknown>;

/**
 * The publisher. `@id` is stable so every other node can reference it rather
 * than restating the organisation, which is what stops two pages describing
 * subtly different companies.
 */
export function organization(): JsonLd {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': ORG_ID,
    name: 'Nevarro',
    url: `${CANONICAL_ORIGIN}/`,
    logo: `${CANONICAL_ORIGIN}/og-image.png`,
    description:
      'A newsletter reader and discovery app: find newsletters worth reading, and read them in one place.',
  };
}

export function website(): JsonLd {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': SITE_ID,
    name: 'Nevarro',
    url: `${CANONICAL_ORIGIN}/`,
    publisher: { '@id': ORG_ID },
    // There IS a public search endpoint now — `/newsletters?q=` searches the
    // whole directory with no account — so this describes a URL pattern that
    // genuinely answers. It used to say the opposite, correctly: discovery lived
    // behind auth and declaring a `SearchAction` would have been markup nobody
    // could use.
    //
    // Worth being straight about the value, because the obvious reason to add
    // this is no longer the real one: GOOGLE RETIRED THE SITELINKS SEARCH BOX,
    // so this buys no rich result there. It is here because other consumers
    // (Bing, assistants reading schema.org) still use it, and because rule 1 at
    // the top of this file cuts both ways — the page has a search box, and the
    // markup should not go on claiming it doesn't.
    potentialAction: {
      '@type': 'SearchAction',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: `${CANONICAL_ORIGIN}/newsletters?q={search_term_string}`,
      },
      'query-input': 'required name=search_term_string',
    },
  };
}

/**
 * `SoftwareApplication`, with no price and no rating.
 *
 * `offers` is deliberately omitted rather than set to 0. Nevarro is free and
 * open source, with dormant plan plumbing behind `PAYWALL`; encoding either
 * state as a machine-readable `Offer` would commit us to a price in a format
 * that outlives the flag. The page says what it costs in words.
 */
export function softwareApplication(): JsonLd {
  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'Nevarro',
    url: `${CANONICAL_ORIGIN}/`,
    applicationCategory: 'BusinessApplication',
    // Web only, and stated accurately: the mobile apps are not distributed.
    // See followups/unshipped-platform-claims.md.
    operatingSystem: 'Web browser',
    publisher: { '@id': ORG_ID },
  };
}

export interface Crumb {
  name: string;
  /** Absolute URL, or omitted for the current page. */
  url?: string;
}

export function breadcrumbList(crumbs: Crumb[]): JsonLd {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map((c, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: c.name,
      ...(c.url ? { item: c.url } : {}),
    })),
  };
}

/**
 * A publication, as a `Periodical`.
 *
 * Only the fields the catalog is willing to stand behind, which is the same set
 * the visible page renders. No `interactionStatistic` (that is a subscriber
 * count in a costume), no `offers` (we do not publish prices), no
 * `aggregateRating` (we have no ratings).
 */
export function periodical(p: Publication, editorial: string | undefined): JsonLd {
  return {
    '@context': 'https://schema.org',
    '@type': 'Periodical',
    name: p.name,
    url: `${CANONICAL_ORIGIN}/newsletter/${p.slug}`,
    description: p.description,
    ...(editorial ? { abstract: editorial } : {}),
    ...(p.author ? { author: { '@type': 'Person', name: p.author } } : {}),
    // `startDate`, NOT `foundingDate`. Validated against schema.org: Periodical
    // inherits from CreativeWorkSeries, which defines `startDate`;
    // `foundingDate` belongs to Organization and is invalid here. The first
    // version of this used `foundingDate` and only checking the vocabulary
    // caught it — the JSON parses either way and every local test passed.
    ...(p.founded ? { startDate: p.founded } : {}),
    about: p.category,
    // The publication's own site, not ours. `sameAs` is the correct property
    // for "this entity also lives here" and keeps us from implying we publish it.
    sameAs: p.signupUrl,
  };
}

export function itemList(name: string, urls: Array<{ name: string; url: string }>): JsonLd {
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name,
    numberOfItems: urls.length,
    itemListElement: urls.map((u, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: u.name,
      url: u.url,
    })),
  };
}

/**
 * The landing page FAQ, built from the entries the page actually renders.
 *
 * Returns `null` when there is nothing visible to mark up, rather than an empty
 * FAQPage — an FAQPage with no questions is markup describing a section that is
 * not there.
 */
export function faqPage(): JsonLd | null {
  const copy = SECTIONS_COPY.en?.faq;
  const free = OPEN_SOURCE_COPY.en;
  if (!copy || !free) return null;

  const items = visibleFaqItems(copy.items, free.faqQ, free.faqA);
  if (items.length === 0) return null;

  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items.map((item) => ({
      '@type': 'Question',
      name: item.q,
      acceptedAnswer: { '@type': 'Answer', text: item.a },
    })),
  };
}

/** Everything the home page declares. */
export function homeJsonLd(): JsonLd[] {
  const faq = faqPage();
  return [organization(), website(), softwareApplication(), ...(faq ? [faq] : [])];
}

/** Exported so a test can assert the free-and-open-source swap reached the markup. */
export const PAYWALL_ACTIVE = PAYWALL;
