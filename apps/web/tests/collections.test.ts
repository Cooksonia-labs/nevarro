import { describe, expect, it } from 'vitest';
import {
  COLLECTIONS,
  COLLECTION_YEAR,
  MIN_COLLECTION_ENTRIES,
  bySlug,
  collectionEntries,
  collectionShortfall,
  COLLECTION_REVIEW_MAX_AGE_DAYS,
  isIndexable,
  publishableCollections,
  reviewIsCurrent,
} from '@nevarro/catalog';
import { ALL_PRERENDER_ROUTES, SITEMAP_ROUTES } from '../src/lib/public-meta';
import { collectionMeta } from '../src/pages/directory/CollectionPage';

/**
 * WHY THIS FILE EXISTS
 * ────────────────────
 * A "best of" page is the easiest thing in this whole effort to get wrong,
 * because the wrong version looks identical to the right one from the outside:
 * a headline, a numbered list, some links. What separates them is whether
 * anyone wrote down why each entry is there.
 *
 * A category sorted by an arbitrary field under a "best" headline is thin
 * content that also makes a claim it has not earned — worse than the category
 * page it duplicates. These assertions are what stop this drifting into that.
 */

/** Claims a curated list is not entitled to make. Same rules as editorial.ts. */
const BANNED = [
  { re: /\b[\d,.]+\s*(k|m|million|thousand)?\+?\s*(readers|subscribers)\b/i, what: 'readership' },
  { re: /\$\s?\d|\b\d+\s*(usd|dollars|per month|a month|\/mo)\b/i, what: 'price' },
  { re: /\b\d(\.\d)?\s*(\/|out of)\s*5\b|\b\d(\.\d)?\s*stars?\b|\brated\s+\d/i, what: 'rating' },
];

describe('collections', () => {
  it('defines some, and publishes only the ones that can be filled', () => {
    // Guard the guard: an empty COLLECTIONS makes every loop below a no-op.
    expect(COLLECTIONS.length).toBeGreaterThan(0);
    expect(publishableCollections().length).toBeGreaterThan(0);

    for (const c of publishableCollections()) {
      expect(
        collectionEntries(c).length,
        `${c.slug} is published with too few entries`,
      ).toBeGreaterThanOrEqual(MIN_COLLECTION_ENTRIES);
    }
  });

  it('states a shortfall rather than padding a thin list', () => {
    // The withheld case has to be a real, reported outcome — not something that
    // silently ships three entries under a "best" headline.
    for (const c of COLLECTIONS) {
      const published = publishableCollections().includes(c);
      const shortfall = collectionShortfall(c);
      if (published) expect(shortfall).toEqual([]);
      else
        expect(shortfall.length, `${c.slug} is withheld with no stated reason`).toBeGreaterThan(0);
    }
  });

  it('never puts a year in a slug', () => {
    // A year in a URL is permanent maintenance debt and a page that is visibly
    // stale every January. It belongs in the title, which is what gets bumped.
    for (const c of COLLECTIONS) {
      expect(c.slug, `${c.slug} has a year in the URL`).not.toMatch(/\b(19|20)\d{2}\b/);
    }
    // …and the title must actually carry it, or nothing tells a reader how
    // current the list is.
    expect(String(COLLECTION_YEAR)).toMatch(/^\d{4}$/);
  });

  it('gives every entry a reason that is specific to that entry', () => {
    for (const c of COLLECTIONS) {
      const reasons = c.entries.map((e) => e.reason);

      for (const e of c.entries) {
        expect(e.reason.length, `${c.slug}/${e.slug} has a stub reason`).toBeGreaterThan(80);
      }

      // Two entries sharing a reason means the list was filled, not written.
      expect(new Set(reasons).size, `${c.slug} repeats a reason`).toBe(reasons.length);

      // A reason that only restates the publication's own description is the
      // category-sort failure wearing a sentence.
      for (const e of c.entries) {
        const p = bySlug(e.slug);
        if (p)
          expect(e.reason, `${c.slug}/${e.slug} just restates the description`).not.toBe(
            p.description,
          );
      }
    }
  });

  it('states how the list was built, in terms a reader can check', () => {
    // E1. Without this a "best of" page is a headline over a list, and the
    // reader has no way to tell it from a category sorted by an arbitrary
    // field. The method is the difference, so it is required rather than
    // optional — a collection cannot publish without one.
    for (const c of publishableCollections()) {
      expect(c.method, `${c.slug} has no selection method`).toBeTruthy();
      expect(c.method.length, `${c.slug} has a stub method`).toBeGreaterThan(120);
    }

    // Pasting one method across five lists would describe an order that is
    // wrong on at least three of them, and say nothing specific about any.
    const methods = COLLECTIONS.map((c) => c.method);
    expect(new Set(methods).size, 'two collections share a selection method').toBe(methods.length);

    // It must not be the intro again. They answer different questions: what the
    // list argues, versus how it was assembled.
    for (const c of COLLECTIONS) expect(c.method).not.toBe(c.intro);
  });

  it('does not imply a ranking algorithm it does not have', () => {
    // "We ranked by our internal score" is not a method a reader can evaluate,
    // and there is no score behind these lists. Claiming one is the fake
    // algorithm that makes a "best of" page untrustworthy the moment anyone
    // looks — and a claim we would then have to keep true.
    const FAKE = /\b(algorithm|internal score|scored by|ranked by|weighted by|our score)\b/i;
    for (const c of COLLECTIONS) {
      expect(FAKE.test(c.method), `${c.slug} implies a ranking system`).toBe(false);
    }
    // And it says what it IS. Hand-picked is the honest answer and the brief's
    // preferred one; this pins that the page admits it.
    for (const c of publishableCollections()) {
      expect(/hand-picked/i.test(c.method), `${c.slug} does not say it is hand-picked`).toBe(true);
    }
  });

  it('only lists publications we are willing to index', () => {
    // A "best of" list linking to a stub is a list nobody checked. Every entry
    // must have hand-written editorial and a signup URL that resolved.
    const bad = COLLECTIONS.flatMap((c) =>
      c.entries
        .map((e) => ({ c: c.slug, e: e.slug, p: bySlug(e.slug) }))
        .filter(({ p }) => !p || !isIndexable(p))
        .map(({ c: cs, e, p }) => `${cs}/${e}: ${p ? 'not indexable' : 'not in the catalog'}`),
    );
    expect(bad, bad.join('\n')).toEqual([]);
  });

  it('never lists the same publication twice on one page', () => {
    for (const c of COLLECTIONS) {
      const slugs = c.entries.map((e) => e.slug);
      expect(new Set(slugs).size, `${c.slug} lists a publication twice`).toBe(slugs.length);
    }
  });

  it('makes no claim a curated list is not entitled to make', () => {
    const offenders = COLLECTIONS.flatMap((c) =>
      c.entries.flatMap((e) =>
        BANNED.filter(({ re }) => re.test(e.reason)).map(
          ({ what }) => `${c.slug}/${e.slug}: ${what}`,
        ),
      ),
    ).concat(
      COLLECTIONS.flatMap((c) =>
        BANNED.filter(({ re }) => re.test(c.intro)).map(({ what }) => `${c.slug} intro: ${what}`),
      ),
    );
    expect(offenders, offenders.join('\n')).toEqual([]);
  });

  it('drops the year from the title once the review goes stale', () => {
    // E5, enforced rather than documented. A rule written in a followup file is
    // a rule nobody runs; this one expires on its own.
    //
    // Both directions, or it is decorative — a test that only checks the fresh
    // case passes just as well against a function that always returns true.
    const c = COLLECTIONS[0]!;
    const reviewed = new Date(`${c.reviewedAt}T00:00:00Z`);
    const days = (n: number) => new Date(reviewed.getTime() + n * 24 * 60 * 60 * 1000);

    const fresh = collectionMeta(c, 5, days(30)).en!.title;
    expect(fresh, 'a recently reviewed list should still be dated').toContain(
      `in ${COLLECTION_YEAR}`,
    );

    const stale = collectionMeta(c, 5, days(COLLECTION_REVIEW_MAX_AGE_DAYS + 30)).en!.title;
    expect(stale, 'a stale list must not assert a year').not.toContain(`in ${COLLECTION_YEAR}`);
    expect(stale, 'the page should still have a title').toContain(c.titlePrefix);

    // The boundary itself, so the comparison cannot silently be off by a year.
    expect(collectionMeta(c, 5, days(COLLECTION_REVIEW_MAX_AGE_DAYS)).en!.title).toContain(
      `in ${COLLECTION_YEAR}`,
    );
    expect(collectionMeta(c, 5, days(COLLECTION_REVIEW_MAX_AGE_DAYS + 1)).en!.title).not.toContain(
      `in ${COLLECTION_YEAR}`,
    );
  });

  it('fails closed on a review date it cannot read', () => {
    // A typo in `reviewedAt` must not be the thing that buys a page unlimited
    // currency. Unparseable and future-dated both mean "cannot claim fresh".
    const now = new Date('2026-09-13T00:00:00Z');
    expect(reviewIsCurrent('not a date', now)).toBe(false);
    expect(reviewIsCurrent('', now)).toBe(false);
    expect(reviewIsCurrent('2027-01-01', now)).toBe(false);
    // And the honest case still works, or the above is passing for the wrong reason.
    expect(reviewIsCurrent('2026-09-01', now)).toBe(true);
  });

  it('has a review date on every collection, and it is a real date', () => {
    for (const c of COLLECTIONS) {
      expect(c.reviewedAt, `${c.slug} has no reviewedAt`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Number.isNaN(Date.parse(c.reviewedAt)), `${c.slug} reviewedAt is unparseable`).toBe(
        false,
      );
    }
  });

  it('is pre-rendered and in the sitemap, and withheld ones are neither', () => {
    const routed = new Set(ALL_PRERENDER_ROUTES.map((r) => r.path));
    const inSitemap = new Set(SITEMAP_ROUTES.map((r) => r.path));

    for (const c of COLLECTIONS) {
      const path = `/best/${c.slug}`;
      const published = publishableCollections().includes(c);
      expect(routed.has(path), `${path} routed=${routed.has(path)}, published=${published}`).toBe(
        published,
      );
      expect(inSitemap.has(path)).toBe(published);
    }
  });

  it('links each entry onward rather than dead-ending', () => {
    // Every entry has to reach its own directory page, and that page has to
    // exist as a route — this is the P6 internal-linking requirement asserted
    // where the links are actually written.
    const routed = new Set(ALL_PRERENDER_ROUTES.map((r) => r.path));
    for (const c of publishableCollections()) {
      for (const p of collectionEntries(c)) {
        expect(routed.has(`/newsletter/${p.slug}`), `${p.slug} has no directory page`).toBe(true);
      }
    }
  });
});
