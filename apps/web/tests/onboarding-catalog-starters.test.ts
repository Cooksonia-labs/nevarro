import { describe, expect, it } from 'vitest';
import type { NewsletterSearchResult } from '@nevarro/api-client';
import { pickCatalogStarters } from '../src/lib/onboarding/starters';

/**
 * First-run suggestions used to be three hardcoded newsletters for everybody,
 * because every leg of the recommender ranks `newsletter_senders` and a new
 * account has none. The user had just declared their interests one screen
 * earlier and nothing read them.
 *
 * These assert the selection, not the fetch — the component only fetches.
 */

function result(over: Partial<NewsletterSearchResult> = {}): NewsletterSearchResult {
  return {
    id: 'example.com',
    name: 'Example',
    domain: 'example.com',
    signupUrl: 'https://example.com/',
    provider: 'custom',
    category: 'tech',
    description: 'A newsletter.',
    region: 'Global',
    subscribers: 1000,
    hot: false,
    ...over,
  } as NewsletterSearchResult;
}

/** `n` results in one category, ranked in the order the catalog returned them. */
function inCategory(category: string, n: number): NewsletterSearchResult[] {
  return Array.from({ length: n }, (_, i) =>
    result({
      id: `${category}-${i}.com`,
      domain: `${category}-${i}.com`,
      name: `${category} ${i}`,
      category,
    }),
  );
}

describe('pickCatalogStarters', () => {
  it('spreads picks across the interests instead of ranking strictly by score', () => {
    // The reason this function exists. `tech` is the broadest category in the
    // catalog, so a plain relevance sort over "tech food gaming" returns three
    // tech newsletters and gives the reader no sign the other two were heard.
    const picks = pickCatalogStarters({
      results: [...inCategory('tech', 5), ...inCategory('food', 5), ...inCategory('gaming', 5)],
      interests: ['tech', 'food', 'gaming'],
    });

    expect(picks.map((p) => p.category)).toEqual(['tech', 'food', 'gaming']);
  });

  it('keeps the catalog’s own ranking within each interest', () => {
    const picks = pickCatalogStarters({
      results: [...inCategory('tech', 3), ...inCategory('food', 3)],
      interests: ['tech', 'food'],
      limit: 4,
    });

    // Round 0 takes the best of each, round 1 the second best — never the
    // second-best tech before the best food.
    expect(picks.map((p) => p.domain)).toEqual([
      'tech-0.com',
      'food-0.com',
      'tech-1.com',
      'food-1.com',
    ]);
  });

  it('fills from the interests that do have results when one is empty', () => {
    // A thin catalog is the normal case for a young deployment. An interest with
    // nothing in it must not cost the reader a card.
    const picks = pickCatalogStarters({
      results: [...inCategory('tech', 4)],
      interests: ['tech', 'gaming'],
    });

    expect(picks).toHaveLength(3);
    expect(picks.every((p) => p.category === 'tech')).toBe(true);
  });

  it('terminates when every bucket is exhausted rather than looping', () => {
    // The round-robin has no natural upper bound; without the exhausted-round
    // check this spins forever on a catalog thinner than `limit`, which is
    // exactly what a new deployment has.
    const picks = pickCatalogStarters({
      results: inCategory('tech', 1),
      interests: ['tech', 'food'],
      limit: 10,
    });

    expect(picks).toHaveLength(1);
  });

  it('ignores categories the reader did not pick', () => {
    // `/discover` is a relevance search, so it returns adjacent hits. A reader
    // who asked for food should not be started on crypto.
    const picks = pickCatalogStarters({
      results: [...inCategory('crypto', 3), ...inCategory('food', 1)],
      interests: ['food'],
    });

    expect(picks.map((p) => p.category)).toEqual(['food']);
  });

  it('skips newsletters the reader already subscribes to', () => {
    const picks = pickCatalogStarters({
      results: [
        result({ id: 'a.com', domain: 'a.com', category: 'tech', subscribed: true }),
        result({ id: 'b.com', domain: 'b.com', category: 'tech' }),
      ],
      interests: ['tech'],
    });

    expect(picks.map((p) => p.domain)).toEqual(['b.com']);
  });

  it('dedupes by domain', () => {
    const picks = pickCatalogStarters({
      results: [
        result({ id: 'a.com', domain: 'a.com', category: 'tech' }),
        result({ id: 'a.com', domain: 'A.com', category: 'tech' }),
      ],
      interests: ['tech'],
    });

    expect(picks).toHaveLength(1);
  });

  it('returns nothing when the reader declared no interests', () => {
    // Not an error — the caller falls back to the curated three rather than
    // rendering an empty shell.
    expect(pickCatalogStarters({ results: inCategory('tech', 3), interests: [] })).toEqual([]);
  });

  it('omits optional fields rather than setting them undefined', () => {
    // `exactOptionalPropertyTypes` — same rule as `toStackItemInput`.
    const [pick] = pickCatalogStarters({
      results: [result({ description: '', signupUrl: '', category: 'tech' })],
      interests: ['tech'],
    });

    expect(pick && 'description' in pick).toBe(false);
    expect(pick && 'signupUrl' in pick).toBe(false);
  });
});
