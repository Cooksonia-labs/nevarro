import { describe, expect, it } from 'vitest';
import type { NewsletterSearchResult, WebNewsletterResult } from '@nevarro/api-client';
import { mergeDiscoverResults } from '../src/lib/discover/merge';

const cat = (over: Partial<NewsletterSearchResult> & { id: string }): NewsletterSearchResult => ({
  name: over.id,
  domain: over.id,
  signupUrl: `https://${over.id}/`,
  provider: 'custom',
  category: 'x',
  description: '',
  region: 'Global',
  subscribers: 0,
  hot: false,
  score: 1,
  subscribed: false,
  paid: false,
  plans: [],
  ...over,
});

const web = (over: Partial<WebNewsletterResult> & { id: string }): WebNewsletterResult => ({
  name: over.id,
  domain: over.id,
  description: '',
  url: `https://${over.id}/`,
  ...over,
});

describe('mergeDiscoverResults', () => {
  it('dedupes web against catalog by domain (catalog wins)', () => {
    const out = mergeDiscoverResults(
      [cat({ id: 'a.com' })],
      [web({ id: 'a.com' }), web({ id: 'b.com' })],
      'a',
    );
    const keys = out.map((i) => `${i.source}:${i.domain}`);
    expect(keys).toContain('catalog:a.com');
    expect(keys).not.toContain('web:a.com');
    expect(keys).toContain('web:b.com');
  });

  it('preserves the catalog server order', () => {
    const out = mergeDiscoverResults(
      [cat({ id: 'first.com' }), cat({ id: 'second.com' }), cat({ id: 'third.com' })],
      [],
      'news',
    );
    expect(out.map((i) => i.domain)).toEqual(['first.com', 'second.com', 'third.com']);
  });

  it('floats an exact web match above the catalog', () => {
    const out = mergeDiscoverResults(
      [cat({ id: 'aaa.com', name: 'Alpha' }), cat({ id: 'bbb.com', name: 'Beta' })],
      [web({ id: 'exactmatch.com', name: 'exactmatch' })],
      'exactmatch',
    );
    expect(out[0]!.domain).toBe('exactmatch.com');
    expect(out[0]!.source).toBe('web');
  });

  it('sinks a weak web match below the catalog', () => {
    const out = mergeDiscoverResults(
      [cat({ id: 'aaa.com', name: 'Alpha' }), cat({ id: 'bbb.com', name: 'Beta' })],
      [web({ id: 'unrelated.com', name: 'Unrelated' })],
      'alpha',
    );
    expect(out[out.length - 1]!.domain).toBe('unrelated.com');
  });

  it('marks items subscribed from the subscribed set', () => {
    const out = mergeDiscoverResults(
      [cat({ id: 'a.com' })],
      [web({ id: 'b.com' })],
      'x',
      new Set(['b.com']),
    );
    expect(out.find((i) => i.domain === 'b.com')?.subscribed).toBe(true);
  });
});
