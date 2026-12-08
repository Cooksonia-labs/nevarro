import { describe, expect, it } from 'vitest';
import type { NewsletterSearchResult } from '@nevarro/api-client';
import { suggestForCategory, toStackItemInput } from '../src/lib/stacks/suggest';

/**
 * The "expand your knowledge" picks shown while adding to a stack.
 *
 * The point of the feature is that a stack *widens* — so the two rules that
 * matter are: only real matches for the category, and prefer newsletters the
 * reader doesn't already follow. Recommending three things they're subscribed
 * to teaches them nothing.
 */
function result(over: Partial<NewsletterSearchResult> = {}): NewsletterSearchResult {
  return {
    id: over.domain ?? 'id',
    name: 'A newsletter',
    domain: 'example.com',
    signupUrl: 'https://example.com/subscribe',
    provider: 'substack',
    category: 'economics',
    description: 'Words about things',
    region: 'Global',
    subscribers: 1000,
    hot: false,
    score: 1,
    subscribed: false,
    paid: false,
    plans: [],
    ...over,
  };
}

describe('suggestForCategory', () => {
  it('returns nothing without a category to widen', () => {
    expect(suggestForCategory({ results: [result()], category: null, excludeDomains: [] })).toEqual(
      [],
    );
    expect(suggestForCategory({ results: [result()], category: '  ', excludeDomains: [] })).toEqual(
      [],
    );
  });

  it('keeps only newsletters in the same category', () => {
    const picks = suggestForCategory({
      results: [
        result({ domain: 'econ.com', category: 'economics' }),
        result({ domain: 'tech.com', category: 'technology' }),
      ],
      category: 'economics',
      excludeDomains: [],
    });
    expect(picks.map((p) => p.domain)).toEqual(['econ.com']);
  });

  it('matches the category case- and whitespace-insensitively', () => {
    const picks = suggestForCategory({
      results: [result({ domain: 'econ.com', category: 'Economics' })],
      category: '  ECONOMICS ',
      excludeDomains: [],
    });
    expect(picks).toHaveLength(1);
  });

  it('drops what the stack already holds, ignoring domain casing', () => {
    const picks = suggestForCategory({
      results: [result({ domain: 'kept.com' }), result({ domain: 'Already.com' })],
      category: 'economics',
      excludeDomains: ['already.com'],
    });
    expect(picks.map((p) => p.domain)).toEqual(['kept.com']);
  });

  it('puts newsletters the reader does not follow first', () => {
    const picks = suggestForCategory({
      results: [
        result({ domain: 'known.com', subscribed: true }),
        result({ domain: 'new.com', subscribed: false }),
      ],
      category: 'economics',
      excludeDomains: [],
    });
    expect(picks.map((p) => p.domain)).toEqual(['new.com', 'known.com']);
  });

  it('caps the list and de-duplicates repeated domains', () => {
    const picks = suggestForCategory({
      results: [
        result({ domain: 'a.com' }),
        result({ domain: 'a.com' }),
        result({ domain: 'b.com' }),
        result({ domain: 'c.com' }),
        result({ domain: 'd.com' }),
      ],
      category: 'economics',
      excludeDomains: [],
    });
    expect(picks.map((p) => p.domain)).toEqual(['a.com', 'b.com', 'c.com']);
  });

  it('honours an explicit limit', () => {
    const picks = suggestForCategory({
      results: [result({ domain: 'a.com' }), result({ domain: 'b.com' })],
      category: 'economics',
      excludeDomains: [],
      limit: 1,
    });
    expect(picks).toHaveLength(1);
  });
});

describe('toStackItemInput', () => {
  it('carries the denormalized fields a stack item stores', () => {
    expect(
      toStackItemInput(result({ domain: 'econ.com', name: 'Money Stuff', provider: 'bloomberg' })),
    ).toEqual({
      domain: 'econ.com',
      name: 'Money Stuff',
      description: 'Words about things',
      signupUrl: 'https://example.com/subscribe',
      platform: 'bloomberg',
      category: 'economics',
    });
  });

  it('omits empty optional fields rather than sending blanks', () => {
    const input = toStackItemInput(
      result({ description: '', signupUrl: '', provider: '', category: 'economics' }),
    );
    expect(input).not.toHaveProperty('description');
    expect(input).not.toHaveProperty('signupUrl');
    expect(input).not.toHaveProperty('platform');
  });
});
