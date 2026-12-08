import { describe, expect, it } from 'vitest';
import {
  breadcrumbList,
  faqPage,
  homeJsonLd,
  itemList,
  organization,
  periodical,
  softwareApplication,
  website,
} from '../src/lib/structured-data';
import { ALL_PRERENDER_ROUTES, SITEMAP_ROUTES } from '../src/lib/public-meta';
import { COMPARISONS, comparisonPath } from '../src/pages/compare/comparisons';
import { bySlug, EDITORIAL, indexablePublications } from '@nevarro/catalog';
import { SECTIONS_COPY } from '../src/pages/marketing/sections.copy';
import { OPEN_SOURCE_COPY } from '../src/pages/marketing/open-source.copy';
import { visibleFaqItems } from '../src/pages/marketing/sections';

/**
 * WHY THIS FILE EXISTS
 * ────────────────────
 * Structured data is the one thing on the site written for a machine rather
 * than a person, which means nobody notices when it stops matching the page. Two
 * failure modes, both silent:
 *
 *   Marking up content that is not visible. The FAQ is the live example — the
 *   raw copy quotes a monthly price, the rendered page swaps that answer for
 *   the free-and-open-source one, and a naive FAQPage would have published the price to search
 *   engines while the page said everything is free.
 *
 *   Emitting a rich-result type we have no data for. `AggregateRating` is the
 *   temptation: it produces stars in search results and we have no ratings of
 *   anything, least of all of other people's newsletters.
 */

const ALL_JSON_LD = ALL_PRERENDER_ROUTES.flatMap((r) => r.jsonLd ?? []);
const serialised = JSON.stringify(ALL_JSON_LD);

describe('structured data', () => {
  it('is attached to the pages that should have it', () => {
    // Guard the guard: with nothing attached, every assertion below is vacuous.
    expect(ALL_JSON_LD.length).toBeGreaterThan(50);

    const byPath = new Map(ALL_PRERENDER_ROUTES.map((r) => [r.path, r]));
    expect(byPath.get('/')?.jsonLd?.map((n) => n['@type'])).toEqual([
      'Organization',
      'WebSite',
      'SoftwareApplication',
      'FAQPage',
    ]);
    expect(byPath.get('/newsletters')?.jsonLd?.map((n) => n['@type'])).toEqual(['BreadcrumbList']);
    expect(byPath.get('/best/ai-newsletters')?.jsonLd?.map((n) => n['@type'])).toEqual([
      'ItemList',
      'BreadcrumbList',
    ]);
    // Comparisons were the only indexable family with no structured data at
    // all, and nothing here noticed because nothing here mentioned them.
    // BreadcrumbList and nothing else: the page renders a real breadcrumb, and
    // it must never grow an Offer — it quotes prices that `visibleRows`
    // withdraws from the visible page after 180 days, so a machine-readable
    // one would outlive the copy it describes.
    expect(byPath.get('/compare/nevarro-vs-meco')?.jsonLd?.map((n) => n['@type'])).toEqual([
      'BreadcrumbList',
    ]);
  });

  it('gives every comparison the same structured data, not just the one above', () => {
    const byPath = new Map(ALL_PRERENDER_ROUTES.map((r) => [r.path, r]));
    expect(COMPARISONS.length).toBeGreaterThan(1);
    for (const c of COMPARISONS) {
      const types = byPath.get(comparisonPath(c.slug))?.jsonLd?.map((n) => n['@type']);
      expect(types, `${c.slug} has no structured data`).toEqual(['BreadcrumbList']);
    }
  });

  it('never emits a rating, a review or an audience number', () => {
    // The whole reason this file is short. These produce stars and counts in
    // search results, and we have the data for none of them.
    for (const banned of [
      'aggregateRating',
      'ratingValue',
      'reviewCount',
      'ratingCount',
      '"Review"',
      'interactionStatistic',
      'userInteractionCount',
      'subscriberCount',
    ]) {
      expect(serialised, `structured data contains ${banned}`).not.toContain(banned);
    }
  });

  it('never prices anything', () => {
    // Nevarro is free and open source, with dormant plans that do not charge. An
    // `Offer` would commit us to a machine-readable price that outlives the
    // `PAYWALL` flag, and we never price a competitor's or a publisher's product.
    //
    // Matched on JSON KEYS and @type values, not on substrings. A bare
    // `.toContain('price')` fires on the FAQ answer to "What does it cost?",
    // which is prose a reader sees and not a machine-readable price at all —
    // and a rule that fires on prose is a rule someone deletes.
    for (const banned of ['"@type":"Offer"', '"offers":', '"price":', '"priceCurrency":']) {
      expect(serialised, `structured data contains ${banned}`).not.toContain(banned);
    }
  });

  it('only describes pages we are asking to index', () => {
    // Structured data on a noindex page describes an entity to a crawler we
    // have just told not to treat the page as one.
    const noindexWithJsonLd = ALL_PRERENDER_ROUTES.filter((r) => r.noindex && r.jsonLd?.length).map(
      (r) => r.path,
    );
    expect(noindexWithJsonLd, noindexWithJsonLd.join('\n')).toEqual([]);
  });

  it('builds the FAQ from what the page actually shows', () => {
    const faq = faqPage();
    expect(faq).not.toBeNull();

    const copy = SECTIONS_COPY.en!.faq;
    const free = OPEN_SOURCE_COPY.en!;
    const visible = visibleFaqItems(copy.items, free.faqQ, free.faqA);
    const marked = faq!.mainEntity as Array<{ name: string; acceptedAnswer: { text: string } }>;

    expect(marked.map((q) => q.name)).toEqual(visible.map((i) => i.q));
    expect(marked.map((q) => q.acceptedAnswer.text)).toEqual(visible.map((i) => i.a));

    // And specifically: the entry the swap replaces must carry the free-and-
    // open-source answer, not the raw copy's monthly price. This is the
    // assertion that would have caught publishing a price the page does not show.
    expect(marked.some((q) => q.name === free.faqQ)).toBe(true);
    expect(JSON.stringify(marked)).toContain(free.faqA);
  });

  it('gives a publication only fields the catalog stands behind', () => {
    const p = bySlug('stratechery')!;
    const node = periodical(p, EDITORIAL[p.slug]?.editorial);

    expect(node['@type']).toBe('Periodical');
    expect(node.name).toBe(p.name);
    expect(node.description).toBe(p.description);
    // `sameAs` points at the publisher's own site — the correct property for
    // "this entity also lives here", and it avoids implying we publish it.
    expect(node.sameAs).toBe(p.signupUrl);
    expect(Object.keys(node)).not.toContain('aggregateRating');
    expect(Object.keys(node)).not.toContain('offers');

    // `startDate`, not `foundingDate`. Periodical inherits from
    // CreativeWorkSeries which defines startDate; foundingDate is an
    // Organization property and is invalid here. Checked against schema.org —
    // the JSON parses either way, so nothing local caught it.
    expect(node.startDate).toBe(p.founded);
    expect(Object.keys(node)).not.toContain('foundingDate');
  });

  it('references one organisation, by id, from every node that names a publisher', () => {
    // Two pages describing subtly different companies is the classic
    // structured-data drift. `@id` makes them the same node.
    const org = organization();
    expect(org['@id']).toBe('https://nevarroapp.com/#organization');
    expect((website().publisher as Record<string, unknown>)['@id']).toBe(org['@id']);
    expect((softwareApplication().publisher as Record<string, unknown>)['@id']).toBe(org['@id']);
  });

  it('points its site search at a page that exists and takes the parameter it names', () => {
    // This test used to assert the OPPOSITE — no `SearchAction`, because the
    // public site had no search and discovery lived behind auth. `/newsletters`
    // now searches the whole directory with no account, so the markup is honest
    // and the guard flipped with it.
    const action = website().potentialAction as Record<string, Record<string, string>>;
    expect(action['@type']).toBe('SearchAction');

    const template = action.target!.urlTemplate!;
    const [url, param] = template.split('?');

    // The route has to be one the build actually pre-renders. Declaring a
    // deep-link target that 404s is the failure this replaces, not an
    // improvement on it.
    const path = url!.replace('https://nevarroapp.com', '');
    expect(ALL_PRERENDER_ROUTES.map((r) => r.path)).toContain(path);

    // And the parameter has to be the one `DirectoryIndexBody` reads.
    expect(param).toBe('q={search_term_string}');
    expect(action['query-input']).toBe('required name=search_term_string');
  });

  it('builds breadcrumbs and item lists with absolute, real URLs', () => {
    const routed = new Set(ALL_PRERENDER_ROUTES.map((r) => r.path));
    const urls = [
      ...JSON.stringify(ALL_JSON_LD).matchAll(/"(?:item|url)":"(https:\/\/nevarroapp\.com[^"]*)"/g),
    ].map((m) => m[1]!.replace('https://nevarroapp.com', ''));

    expect(urls.length).toBeGreaterThan(20);
    const dangling = [...new Set(urls)].filter((u) => u !== '/' && !routed.has(u));
    expect(
      dangling,
      `structured data points at pages that do not exist:\n${dangling.join('\n')}`,
    ).toEqual([]);
  });

  it('keeps ItemList in the order the page renders', () => {
    const list = itemList('x', [
      { name: 'a', url: 'https://nevarroapp.com/newsletter/a' },
      { name: 'b', url: 'https://nevarroapp.com/newsletter/b' },
    ]);
    const items = list.itemListElement as Array<{ position: number; name: string }>;
    expect(items.map((i) => i.position)).toEqual([1, 2]);
    expect(items.map((i) => i.name)).toEqual(['a', 'b']);
    expect(list.numberOfItems).toBe(2);
  });

  it('omits the item URL on the current breadcrumb', () => {
    // The last crumb is the page you are on. Giving it an `item` invites a
    // crawler to treat it as a separate destination.
    const crumbs = breadcrumbList([
      { name: 'Home', url: 'https://nevarroapp.com/' },
      { name: 'Here' },
    ]);
    const items = crumbs.itemListElement as Array<Record<string, unknown>>;
    expect(items[0]!.item).toBe('https://nevarroapp.com/');
    expect(items[1]).not.toHaveProperty('item');
  });

  it('covers every indexable publication, and no more', () => {
    const withPeriodical = ALL_PRERENDER_ROUTES.filter((r) =>
      r.jsonLd?.some((n) => n['@type'] === 'Periodical'),
    );
    expect(withPeriodical.length).toBe(indexablePublications.length);
    for (const r of withPeriodical) {
      expect(
        SITEMAP_ROUTES.some((s) => s.path === r.path),
        `${r.path} marked up but not in the sitemap`,
      ).toBe(true);
    }
  });

  it('is valid JSON that survives serialisation', () => {
    for (const node of ALL_JSON_LD) {
      const round = JSON.parse(JSON.stringify(node));
      expect(round['@context']).toBe('https://schema.org');
      expect(typeof round['@type']).toBe('string');
    }
  });
});

describe('homeJsonLd', () => {
  it('is the full set, in a stable order', () => {
    expect(homeJsonLd().map((n) => n['@type'])).toEqual([
      'Organization',
      'WebSite',
      'SoftwareApplication',
      'FAQPage',
    ]);
  });
});
