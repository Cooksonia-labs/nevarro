import { describe, expect, it } from 'vitest';
import { parseAskWindow, windowFilterClause } from '../src/services/ask/window.js';

/**
 * The time-window parser behind "what is going on with AI in the past week".
 *
 * Two failure directions, and they are not symmetric. Failing to recognise a
 * window costs recency — retrieval behaves as it did before. **Inventing** one
 * hides editions the reader asked for, and the answer still reads fine, so the
 * negative cases below matter more than the positive ones.
 */
const NOW = new Date('2026-09-19T12:00:00.000Z');

function daysBack(n: number): string {
  return new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000).toISOString();
}

describe('parseAskWindow', () => {
  it('reads the literal question this feature was built for', () => {
    const w = parseAskWindow('what is going on with AI in the past week', NOW);
    expect(w).not.toBeNull();
    expect(w?.since.toISOString()).toBe(daysBack(7));
    expect(w?.label).toBe('the past week');
  });

  it.each([
    ['past week', 7],
    ['last week', 7],
    ['this week', 7],
    ['last 7 days', 7],
    ['recently', 7],
    ['past month', 30],
    ['last 30 days', 30],
    ['past two weeks', 14],
    ['past quarter', 90],
    ['last six months', 180],
    ['past few days', 3],
    ['last 24 hours', 1],
  ])('resolves %s to %i days', (phrase, days) => {
    const w = parseAskWindow(`what happened in ${phrase}`, NOW);
    expect(w?.since.toISOString()).toBe(daysBack(days));
  });

  it('survives punctuation, capitals and a question mark', () => {
    const w = parseAskWindow("What's going on with AI in the PAST WEEK?", NOW);
    expect(w?.since.toISOString()).toBe(daysBack(7));
  });

  // The important half. Each of these is a question that must retrieve exactly
  // as it did before this module existed.
  it.each([
    'what did Stratechery say about Apple',
    'summarize this issue',
    'who writes about climate',
    'find me cooking newsletters',
    'hello',
    '',
    '   ',
  ])('returns null for %j', (question) => {
    expect(parseAskWindow(question, NOW)).toBeNull();
  });

  it('does not mistake "weekly" or "weekend digest" for a week window', () => {
    // Neither contains a recognised phrase; if a future edit makes the match
    // fuzzy, these are what break first.
    expect(parseAskWindow('what is in my weekly digest', NOW)).toBeNull();
    expect(parseAskWindow('show me the weekend roundup', NOW)).toBeNull();
  });

  it('prefers the longer phrase when one contains another', () => {
    // "past two weeks" contains neither "past week" nor "this week" as a
    // substring, but "past 3 months" must not be read as "past 3 days".
    expect(parseAskWindow('anything in the past two weeks', NOW)?.since.toISOString()).toBe(
      daysBack(14),
    );
    expect(parseAskWindow('anything in the past 30 days', NOW)?.since.toISOString()).toBe(
      daysBack(30),
    );
    expect(parseAskWindow('anything in the past 3 days', NOW)?.since.toISOString()).toBe(
      daysBack(3),
    );
  });

  it('never reads the clock itself', () => {
    // Same question, two injected clocks, two different bounds. If the module
    // ever called `new Date()` internally these would collapse to one value.
    const a = parseAskWindow('past week', new Date('2026-01-01T00:00:00.000Z'));
    const b = parseAskWindow('past week', new Date('2026-06-01T00:00:00.000Z'));
    expect(a?.since.toISOString()).not.toBe(b?.since.toISOString());
  });
});

describe('windowFilterClause', () => {
  it('emits whole SECONDS, not milliseconds', () => {
    // The edition index stores `received_at` as a unix second count. A
    // millisecond bound here is ~1000x too large, matches nothing, and reads as
    // "no sources" rather than as a bug — which is exactly why this is pinned.
    const w = parseAskWindow('past week', NOW);
    expect(w).not.toBeNull();
    const clause = windowFilterClause(w!);
    const seconds = Number(clause.split('>=')[1]);
    expect(clause).toBe(`received_at:>=${Math.floor(w!.since.getTime() / 1000)}`);
    expect(seconds).toBeLessThan(2_000_000_000);
    expect(seconds).toBeGreaterThan(1_000_000_000);
  });
});
