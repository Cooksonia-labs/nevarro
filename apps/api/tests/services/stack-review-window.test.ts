import { describe, expect, it } from 'vitest';
import {
  currentWindowStart,
  previousWindowStart,
  WINDOW_MS,
  windowEnd,
} from '../../src/services/stack-review/window.js';

/**
 * Window bucketing is the cache key, so an off-by-one here means either a review
 * regenerated on every request (burning a model call per page load) or a stale
 * review served into a new week.
 */
describe('currentWindowStart', () => {
  it('returns the same Monday midnight for every instant in one week', () => {
    // Mon 2026-07-27 through Sun 2026-08-02 all belong to the 07-27 window.
    const monday = currentWindowStart(new Date('2026-07-27T00:00:00.000Z'));
    expect(monday.toISOString()).toBe('2026-07-27T00:00:00.000Z');

    for (const instant of [
      '2026-07-27T00:00:00.000Z',
      '2026-07-27T23:59:59.999Z',
      '2026-07-30T13:45:12.000Z',
      '2026-08-02T23:59:59.999Z',
    ]) {
      expect(currentWindowStart(new Date(instant)).toISOString()).toBe('2026-07-27T00:00:00.000Z');
    }
  });

  it('rolls over to the next Monday at the week boundary', () => {
    expect(currentWindowStart(new Date('2026-08-03T00:00:00.000Z')).toISOString()).toBe(
      '2026-08-03T00:00:00.000Z',
    );
  });

  it('buckets Sunday back to its own Monday, not forward to the next one', () => {
    // getUTCDay() is 0 on Sunday; a naive `day - 1` shift lands 6 days wrong.
    expect(currentWindowStart(new Date('2026-08-02T12:00:00.000Z')).toISOString()).toBe(
      '2026-07-27T00:00:00.000Z',
    );
  });

  it('always lands on a UTC Monday at exact midnight', () => {
    // Walk 40 consecutive days across a month boundary.
    const base = Date.UTC(2026, 6, 20);
    for (let day = 0; day < 40; day += 1) {
      const start = currentWindowStart(new Date(base + day * 24 * 60 * 60 * 1000 + 3_600_000));
      expect(start.getUTCDay()).toBe(1);
      expect(start.getUTCHours()).toBe(0);
      expect(start.getUTCMinutes()).toBe(0);
      expect(start.getUTCSeconds()).toBe(0);
      expect(start.getUTCMilliseconds()).toBe(0);
    }
  });
});

describe('previousWindowStart / windowEnd', () => {
  it('steps back exactly one week', () => {
    const start = currentWindowStart(new Date('2026-07-29T10:00:00.000Z'));
    expect(previousWindowStart(start).toISOString()).toBe('2026-07-20T00:00:00.000Z');
  });

  it('ends where the next window begins, so windows tile with no gap or overlap', () => {
    const start = currentWindowStart(new Date('2026-07-29T10:00:00.000Z'));
    expect(windowEnd(start).getTime() - start.getTime()).toBe(WINDOW_MS);
    expect(windowEnd(start).toISOString()).toBe(
      currentWindowStart(new Date('2026-08-03T00:00:00.000Z')).toISOString(),
    );
  });
});
