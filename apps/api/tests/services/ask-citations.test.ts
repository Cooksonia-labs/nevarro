import { describe, expect, it } from 'vitest';
import { sanitizeCitationMarkers } from '../../src/services/ai/citations.js';

/**
 * The provider is not trusted to cite honestly. Ask's `Citation[]` is the
 * retrieved set itself and cannot be hallucinated, but the `[n]` markers inside
 * the prose index into it and were never checked — a `[7]` over five sources
 * renders a chip pointing at nothing.
 */
describe('sanitizeCitationMarkers', () => {
  it('keeps markers that point at a supplied source', () => {
    const out = sanitizeCitationMarkers('The Fed held rates [1], and bonds rallied [2][3].', 3);
    expect(out.text).toBe('The Fed held rates [1], and bonds rallied [2][3].');
    expect(out.cited).toEqual([1, 2, 3]);
    expect(out.dropped).toEqual([]);
  });

  it('drops a marker past the end of the supplied sources', () => {
    const out = sanitizeCitationMarkers('Rates held [1] and inflation cooled [7].', 5);
    expect(out.text).toBe('Rates held [1] and inflation cooled.');
    expect(out.cited).toEqual([1]);
    expect(out.dropped).toEqual([7]);
  });

  // The prompt numbers sources from 1, so [0] is never valid.
  it('drops the zero marker', () => {
    const out = sanitizeCitationMarkers('Something happened [0].', 3);
    expect(out.text).toBe('Something happened.');
    expect(out.dropped).toEqual([0]);
  });

  // With nothing retrieved every marker is a fabrication.
  it('drops every marker when no sources were supplied', () => {
    const out = sanitizeCitationMarkers('I found this [1][2].', 0);
    expect(out.text).toBe('I found this.');
    expect(out.cited).toEqual([]);
    expect(out.dropped).toEqual([1, 2]);
  });

  it('reports each index once however often it appears', () => {
    const out = sanitizeCitationMarkers('[9] a [9] b [1] c [1] d [9]', 1);
    expect(out.cited).toEqual([1]);
    expect(out.dropped).toEqual([9]);
  });

  it('closes the gap a removed marker leaves before punctuation', () => {
    expect(sanitizeCitationMarkers('Rates rose [4].', 1).text).toBe('Rates rose.');
    expect(sanitizeCitationMarkers('Rates rose [4] sharply.', 1).text).toBe('Rates rose sharply.');
  });

  /**
   * An untouched answer must come back byte-identical — reflowing prose nobody
   * complained about is its own regression.
   */
  it('leaves an answer with no invalid markers exactly as written', () => {
    const original = "I couldn't find that in your newsletters.\n\n  Indented   spacing  kept.";
    expect(sanitizeCitationMarkers(original, 4).text).toBe(original);
  });

  it('leaves marker-free prose alone', () => {
    const original = 'No citations here at all.';
    expect(sanitizeCitationMarkers(original, 3).text).toBe(original);
    expect(sanitizeCitationMarkers(original, 3).dropped).toEqual([]);
  });

  // Bracketed text that isn't a citation is not ours to rewrite.
  it('ignores brackets that are not numeric markers', () => {
    const original = 'They wrote [sic] and [see below] in the edition [1].';
    expect(sanitizeCitationMarkers(original, 1).text).toBe(original);
  });

  /**
   * An answer must never be lost to a bad marker — dropping rather than
   * rejecting is the convention stack-review/parse.ts already set.
   */
  it('never throws and always returns text', () => {
    for (const input of ['', '[', '[]', '[99999999]', '[1', '1]']) {
      expect(() => sanitizeCitationMarkers(input, 2)).not.toThrow();
      expect(typeof sanitizeCitationMarkers(input, 2).text).toBe('string');
    }
  });
});
