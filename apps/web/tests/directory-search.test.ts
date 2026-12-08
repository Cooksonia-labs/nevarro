import { describe, expect, it } from 'vitest';
import type { NewsletterSearchResult } from '@nevarro/api-client';
import { combineResults, searchPublications } from '../src/lib/directory-search';
import { directoryPublications, type Publication } from '../src/lib/directory';

/**
 * Ranking is exercised against fixtures rather than the 575 real publications,
 * because a rule like "an exact name beats a description mention" is a statement
 * about the scoring, and pinning it to whatever Stratechery's blurb says today
 * turns a catalog sync into a failing test about something else.
 *
 * The default pool is covered separately, at the bottom — an injected fixture
 * that is the only thing the suite ever searches would prove the ranking works
 * on data the app never uses.
 */

/** Domains are explicit: `${slug}.com` would make the domain label match queries. */
function PUB(over: Partial<Publication> & Pick<Publication, 'slug' | 'name'>): Publication {
  return {
    domain: `${over.slug}.invalid`,
    signupUrl: `https://${over.slug}.invalid/`,
    description: '',
    category: 'tech',
    region: 'Global',
    signupUrlResolves: true,
    signupUrlVerdict: 'UNMEASURED',
    relatedDomains: [],
    ...over,
  };
}

// Every name and domain here is deliberately free of the word "crypto" except
// where the case is about it.
const EXACT_NAME = PUB({ slug: 'a1', name: 'Crypto', domain: 'a1.invalid', category: 'finance' });
const PREFIX_NAME = PUB({ slug: 'a2', name: 'Crypto Daily', domain: 'a2.invalid' });
const MENTION = PUB({
  slug: 'a3',
  name: 'Zebra Post',
  domain: 'a3.invalid',
  description: 'All about crypto markets.',
});
const CATEGORY_ONLY = PUB({
  slug: 'a4',
  name: 'Quiet Ledger',
  domain: 'a4.invalid',
  description: 'Markets and money, weekly.',
  category: 'crypto',
});
const UNRELATED = PUB({
  slug: 'a5',
  name: 'Garden Weekly',
  domain: 'a5.invalid',
  description: 'Plants.',
  category: 'design',
});

const POOL = [UNRELATED, CATEGORY_ONLY, MENTION, PREFIX_NAME, EXACT_NAME];

describe('searchPublications', () => {
  it('returns nothing for an empty or blank query', () => {
    expect(searchPublications('', POOL)).toEqual([]);
    expect(searchPublications('   ', POOL)).toEqual([]);
  });

  it('ranks exact name over prefix over description mention over category', () => {
    // Asserted as an ordered list of slugs, not with `toContain`. A membership
    // assertion here passes for every permutation, which is every way this can
    // be wrong.
    expect(searchPublications('crypto', POOL).map((p) => p.slug)).toEqual(['a1', 'a2', 'a3', 'a4']);
  });

  it('drops publications that match nothing', () => {
    expect(searchPublications('crypto', POOL).map((p) => p.slug)).not.toContain('a5');
  });

  it('finds a publication by its author, who appears in no other field', () => {
    const authored = PUB({
      slug: 'b1',
      name: 'Quiet Ledger',
      domain: 'b1.invalid',
      description: 'Business analysis, twice a week.',
      author: 'Ben Thompson',
    });
    // Guard the premise: if the name or description ever grew the author's name
    // this test would pass through `matchTier` and stop testing the boost.
    expect(
      `${authored.name} ${authored.domain} ${authored.description}`.toLowerCase(),
    ).not.toContain('thompson');
    expect(searchPublications('ben thompson', [UNRELATED, authored]).map((p) => p.slug)).toEqual([
      'b1',
    ]);
  });

  it('reaches a category member whose own text never says the category', () => {
    expect(CATEGORY_ONLY.description.toLowerCase()).not.toContain('crypto');
    expect(searchPublications('crypto', [UNRELATED, CATEGORY_ONLY]).map((p) => p.slug)).toEqual([
      'a4',
    ]);
  });

  it('does not treat "uncategorized" as a category to search', () => {
    const uncat = PUB({
      slug: 'c1',
      name: 'Zebra Post',
      domain: 'c1.invalid',
      description: 'Nothing in particular.',
      category: 'uncategorized',
    });
    expect(searchPublications('uncategorized', [uncat])).toEqual([]);
  });

  it('requires every word of a phrase, not just one of them', () => {
    // The bug this pins, found by running it: `matchTier`'s tier 1 is "some of
    // the words appeared", and one of the words in a real publication title is
    // "a" — which appears in almost every description in the catalog. Searching
    // "A Byte of Coding Newsletter" returned 573 of 575 publications under a
    // headline that said "573 results".
    //
    // Asserted against the REAL catalog on purpose: a five-row fixture cannot
    // reproduce a failure whose whole character is its scale.
    const phrase = 'A Byte of Coding Newsletter';
    const hits = searchPublications(phrase);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.length).toBeLessThan(directoryPublications().length / 10);

    // And a phrase whose words are split across different publications matches
    // neither of them.
    expect(
      searchPublications('crypto gardening', [
        CATEGORY_ONLY,
        PUB({ slug: 'd1', name: 'Zebra Post', domain: 'd1.invalid', description: 'Gardening.' }),
      ]),
    ).toEqual([]);
  });

  it('searches the real catalog when no pool is passed', () => {
    // A plain, unique name, chosen by shape rather than hardcoded, so a catalog
    // sync cannot quietly turn this into a test of nothing.
    const names = directoryPublications().map((p) => p.name);
    const real = directoryPublications().find(
      (p) =>
        /^[A-Za-z][A-Za-z0-9 ]{4,}$/.test(p.name) && names.filter((n) => n === p.name).length === 1,
    );
    expect(real).toBeDefined();
    expect(searchPublications(real!.name)[0]?.slug).toBe(real!.slug);
  });
});

function REMOTE(id: string, domain: string): NewsletterSearchResult {
  return {
    id,
    name: id,
    domain,
    signupUrl: `https://${domain}/`,
    provider: 'substack',
    category: 'tech',
    description: 'A newsletter.',
    region: 'Global',
    subscribers: 1000,
    hot: false,
    score: 1,
    subscribed: false,
    paid: false,
    plans: [],
  };
}

/** A query no publication in the real catalog can match on any field. */
const NONSENSE = 'zzqqxxvvjjkk';

describe('combineResults', () => {
  it('promotes an engine result we publish a page for into the local list', () => {
    const known = directoryPublications()[0]!;
    expect(searchPublications(NONSENSE)).toEqual([]);

    const { local, remote } = combineResults(NONSENSE, [REMOTE('r1', known.domain)]);
    expect(local.map((p) => p.slug)).toEqual([known.slug]);
    expect(remote).toEqual([]);
  });

  it('keeps an engine result we have no page for separate', () => {
    const { local, remote } = combineResults(NONSENSE, [
      REMOTE('r2', 'definitely-not-in-the-catalog.invalid'),
    ]);
    expect(local).toEqual([]);
    expect(remote.map((r) => r.id)).toEqual(['r2']);
  });

  it('does not list a publication twice when both legs find it', () => {
    const known = directoryPublications()[0]!;
    const { local } = combineResults(known.name, [REMOTE('r3', known.domain)]);
    expect(local.filter((p) => p.slug === known.slug)).toHaveLength(1);
  });

  it('matches the engine domain case-insensitively', () => {
    const known = directoryPublications()[0]!;
    const { local, remote } = combineResults(NONSENSE, [REMOTE('r4', known.domain.toUpperCase())]);
    expect(local.map((p) => p.slug)).toEqual([known.slug]);
    expect(remote).toEqual([]);
  });
});
