import { describe, expect, it } from 'vitest';
import { extractJsonObject, parseReview } from '../../src/services/stack-review/parse.js';
import { MAX_NARRATIVE_CHARS, MAX_TOPICS } from '../../src/services/stack-review/prompt.js';
import type { CorpusEdition } from '../../src/services/stack-review/types.js';

/**
 * `parse.ts` is the boundary between model output and what we render, so these
 * tests are mostly adversarial: the model can hallucinate citations, inflate
 * counts, flood topics, or return prose. None of that may reach the UI.
 */

function edition(senderId: string, subject: string): CorpusEdition {
  return {
    citation: {
      issueId: `issue-${subject}`,
      subject,
      senderId,
      senderName: senderId,
      domain: `${senderId}.com`,
      snippet: '',
      origin: 'library',
    },
    content: subject,
  };
}

/** Three editions from two distinct senders. */
const EDITIONS: CorpusEdition[] = [
  edition('alpha', 'one'),
  edition('beta', 'two'),
  edition('alpha', 'three'),
];

function body(topics: unknown, narrative = 'A narrative.'): string {
  return JSON.stringify({ topics, narrative });
}

describe('extractJsonObject', () => {
  it('parses a bare object', () => {
    expect(extractJsonObject('{"a":1}')).toEqual({ a: 1 });
  });

  it('parses an object inside a ```json fence', () => {
    expect(extractJsonObject('```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });

  it('parses an object wrapped in explanatory prose', () => {
    expect(extractJsonObject('Sure! Here you go:\n{"a":1}\nHope that helps.')).toEqual({ a: 1 });
  });

  it('returns null for prose with no object', () => {
    expect(extractJsonObject('I could not find any topics.')).toBeNull();
  });

  it('returns null for truncated JSON', () => {
    expect(extractJsonObject('{"topics":[{"label":"AI ag')).toBeNull();
  });
});

describe('parseReview', () => {
  it('derives mentions and newsletterCount from the citations, ignoring the model', () => {
    // The model claims 99 mentions across 42 newsletters; only 2 editions from 2
    // senders are actually cited.
    const raw = body([
      {
        label: 'on-device AI',
        trend: 'rising',
        sourceIndices: [1, 2],
        mentions: 99,
        newsletterCount: 42,
      },
    ]);
    const parsed = parseReview(raw, EDITIONS);
    expect(parsed?.topics).toHaveLength(1);
    expect(parsed?.topics[0]?.mentions).toBe(2);
    // Editions 2 and 3 are senders beta + alpha → 2 distinct newsletters.
    expect(parsed?.topics[0]?.newsletterCount).toBe(2);
  });

  it('counts one newsletter when both cited editions share a sender', () => {
    const raw = body([{ label: 'AI', trend: 'steady', sourceIndices: [1, 3] }]);
    const parsed = parseReview(raw, EDITIONS);
    // Editions 1 and 3 are both from alpha.
    expect(parsed?.topics[0]?.mentions).toBe(2);
    expect(parsed?.topics[0]?.newsletterCount).toBe(1);
  });

  it('drops citations pointing past the end of the retrieved editions', () => {
    const raw = body([{ label: 'AI', trend: 'new', sourceIndices: [1, 7, 99] }]);
    const parsed = parseReview(raw, EDITIONS);
    expect(parsed?.topics[0]?.sourceIndices).toEqual([0]);
    expect(parsed?.topics[0]?.mentions).toBe(1);
  });

  it('drops a topic whose every citation is invalid', () => {
    // An uncited trend claim is exactly what must not ship.
    const raw = body([
      { label: 'hallucinated', trend: 'rising', sourceIndices: [42] },
      { label: 'real', trend: 'new', sourceIndices: [1] },
    ]);
    const parsed = parseReview(raw, EDITIONS);
    expect(parsed?.topics.map((t) => t.label)).toEqual(['real']);
  });

  it('drops a topic with an empty citation list', () => {
    const raw = body([{ label: 'vibes', trend: 'rising', sourceIndices: [] }]);
    expect(parseReview(raw, EDITIONS)?.topics).toEqual([]);
  });

  it('rejects index 0, since the prompt numbers editions from 1', () => {
    // A 0 would silently become -1 and, unguarded, index from the end.
    const raw = body([{ label: 'off by one', trend: 'new', sourceIndices: [0] }]);
    expect(parseReview(raw, EDITIONS)?.topics).toEqual([]);
  });

  it('does not let a repeated index inflate mentions', () => {
    const raw = body([{ label: 'AI', trend: 'new', sourceIndices: [1, 1, 1, 1] }]);
    expect(parseReview(raw, EDITIONS)?.topics[0]?.mentions).toBe(1);
  });

  it(`caps topics at ${MAX_TOPICS}`, () => {
    const flood = Array.from({ length: 30 }, (_, i) => ({
      label: `topic ${i}`,
      trend: 'new',
      sourceIndices: [1],
    }));
    expect(parseReview(body(flood), EDITIONS)?.topics).toHaveLength(MAX_TOPICS);
  });

  it('collapses labels that differ only by case or whitespace', () => {
    const raw = body([
      { label: 'AI agents', trend: 'new', sourceIndices: [1] },
      { label: 'ai   agents', trend: 'rising', sourceIndices: [2] },
    ]);
    expect(parseReview(raw, EDITIONS)?.topics).toHaveLength(1);
  });

  it('falls back to "new" for an unrecognized trend', () => {
    const raw = body([{ label: 'AI', trend: 'EXPLODING', sourceIndices: [1] }]);
    expect(parseReview(raw, EDITIONS)?.topics[0]?.trend).toBe('new');
  });

  it('normalizes trend casing', () => {
    const raw = body([{ label: 'AI', trend: 'RISING', sourceIndices: [1] }]);
    expect(parseReview(raw, EDITIONS)?.topics[0]?.trend).toBe('rising');
  });

  it('truncates an over-long narrative', () => {
    const raw = body([{ label: 'AI', trend: 'new', sourceIndices: [1] }], 'x'.repeat(500));
    const narrative = parseReview(raw, EDITIONS)?.narrative ?? '';
    expect(narrative.length).toBeLessThanOrEqual(MAX_NARRATIVE_CHARS);
    expect(narrative.endsWith('…')).toBe(true);
  });

  it('returns an empty review for a genuinely quiet week', () => {
    const parsed = parseReview(body([], 'This stack was quiet this week.'), EDITIONS);
    expect(parsed?.topics).toEqual([]);
    expect(parsed?.narrative).toBe('This stack was quiet this week.');
  });

  it('returns null (not an empty review) when output is unparseable', () => {
    // Distinct from a quiet week: the caller must retry rather than cache this.
    expect(parseReview('I am unable to help with that.', EDITIONS)).toBeNull();
  });

  it('returns null when the JSON is the wrong shape entirely', () => {
    expect(parseReview('{"topics":"lots of them"}', EDITIONS)).toBeNull();
  });

  it('tolerates missing fields by treating them as absent', () => {
    const parsed = parseReview('{}', EDITIONS);
    expect(parsed).toEqual({ topics: [], narrative: '' });
  });

  it('drops a blank label', () => {
    const raw = body([{ label: '   ', trend: 'new', sourceIndices: [1] }]);
    expect(parseReview(raw, EDITIONS)?.topics).toEqual([]);
  });

  it('truncates a fractional index toward the intended edition', () => {
    const raw = body([{ label: 'AI', trend: 'new', sourceIndices: [2.7] }]);
    expect(parseReview(raw, EDITIONS)?.topics[0]?.sourceIndices).toEqual([1]);
  });
});
