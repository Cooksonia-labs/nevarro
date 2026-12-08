import { describe, expect, it } from 'vitest';
import type { Recommendation } from '@nevarro/api-client';
import {
  isPresentableStarter,
  pickStarterSuggestions,
  POPULAR_STARTERS,
} from '../src/components/onboarding/OnboardingSuggestions';

function rec(
  id: string,
  fromName: string,
  fromEmail: string,
  domain: string,
  blurb: string | null = null,
  category: string | null = null,
): Recommendation {
  return {
    senderId: id,
    sender: { id, fromName, fromEmail, domain, category },
    isEditorial: blurb !== null,
    editorialBlurb: blurb,
    score: 1,
    components: { cf: 0, content: 0, editorial: 0, popularity: 0 },
  };
}

describe('pickStarterSuggestions', () => {
  it('falls back to the seed catalog when there are no recommendations', () => {
    expect(pickStarterSuggestions(undefined)).toEqual(POPULAR_STARTERS);
    expect(pickStarterSuggestions([])).toEqual(POPULAR_STARTERS);
  });

  it('maps recommendations to starter cards using the sender domain + blurb', () => {
    const out = pickStarterSuggestions([
      // email host differs from the newsletter domain — the domain field wins.
      rec(
        's1',
        'Stratechery',
        'ben@mail.stratechery.com',
        'stratechery.com',
        'Daily tech strategy',
      ),
      rec('s2', 'Platformer', 'casey@platformer.news', 'platformer.news'),
    ]);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({
      newsletterId: 's1',
      name: 'Stratechery',
      domain: 'stratechery.com',
      description: 'Daily tech strategy',
    });
    expect(out[1]?.description).toBeUndefined();
  });

  it('caps at the limit', () => {
    const many = Array.from({ length: 5 }, (_, i) =>
      rec(`s${i}`, `N${i}`, `a@d${i}.com`, `d${i}.com`),
    );
    expect(pickStarterSuggestions(many, 3)).toHaveLength(3);
  });
});

describe('isPresentableStarter', () => {
  it('drops a row the catalog explicitly failed to classify', () => {
    // The production case: a crawled person's name shown as one of three
    // starter cards to a reader who had just picked Tech and AI.
    expect(
      isPresentableStarter(rec('s1', 'Ross Boulton', 'r@b.com', 'b.com', null, 'uncategorized')),
    ).toBe(false);
    expect(isPresentableStarter(rec('s2', '  ', 'a@b.com', 'b.com'))).toBe(false);
  });

  it('keeps an unclassified row — null is "not looked at yet", not "junk"', () => {
    expect(isPresentableStarter(rec('s3', 'Platformer', 'c@p.news', 'p.news'))).toBe(true);
    expect(isPresentableStarter(rec('s4', 'Stratechery', 'b@s.com', 's.com', null, 'tech'))).toBe(
      true,
    );
  });
});

describe('pickStarterSuggestions filtering', () => {
  it('excludes unpresentable rows rather than showing them', () => {
    const out = pickStarterSuggestions([
      rec('good', 'Platformer', 'c@p.news', 'p.news'),
      rec('bad', 'Ross Boulton', 'r@b.com', 'b.com', null, 'uncategorized'),
    ]);
    expect(out.map((s) => s.newsletterId)).toEqual(['good']);
  });

  it('falls back to the seed list when every row is unpresentable', () => {
    // Not "the recommender answered, so use it" — an answer of only junk is
    // the same as no answer, and the seed list is strictly better than junk.
    const out = pickStarterSuggestions([
      rec('b1', 'Ross Boulton', 'r@b.com', 'b.com', null, 'uncategorized'),
      rec('b2', '', 'x@y.com', 'y.com'),
    ]);
    expect(out).toEqual(POPULAR_STARTERS.slice(0, 3));
  });
});
