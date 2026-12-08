import { describe, expect, it } from 'vitest';
import {
  ROTATION_HANDS,
  ROTATION_POOL,
  ROTATION_WINDOW,
  localDayNumber,
  rotatingHand,
  stableSeed,
} from '../src/services/digest/recommendation-rotation.js';

/**
 * Which three recommendations the digest footer shows, and that it is not the
 * same three every day.
 *
 * The block this covers had **no test at all** before this file: nothing in the
 * repo asserted on `Recommended for you`, the `digest-recommendations` testid,
 * or the selection behind them, and `digest-subject.test.ts`'s fixture sets
 * `includeRecommendations: false` so the section never even rendered. It was
 * also the component with the actual defect — a deterministic popularity query
 * with no time term, serving one reader the identical trio indefinitely.
 *
 * Pure, no DB.
 */

/** A ranked pool, highest rank first, labelled by position. */
function pool(size: number): string[] {
  return Array.from({ length: size }, (_, n) => `rank-${n}`);
}

const SEED = stableSeed('user-1');

describe('stableSeed', () => {
  it('is stable across calls', () => {
    expect(stableSeed('user-1')).toBe(stableSeed('user-1'));
  });

  it('separates two readers', () => {
    expect(stableSeed('user-1')).not.toBe(stableSeed('user-2'));
  });

  it('stays inside an unsigned 32-bit integer', () => {
    for (const id of ['user-1', 'user-2', '', 'a'.repeat(200)]) {
      const seed = stableSeed(id);
      expect(Number.isInteger(seed)).toBe(true);
      expect(seed).toBeGreaterThanOrEqual(0);
      expect(seed).toBeLessThan(2 ** 32);
    }
  });
});

describe('rotatingHand', () => {
  /**
   * **The pair that makes a silent no-op impossible to ship.**
   *
   * Replace the body of `rotatingHand` with `pool.slice(0, window)` and the
   * first assertion still passes — a frozen list is perfectly stable. Only the
   * second one fails. Both are needed: stability is the preview-matches-the-send
   * guarantee, and difference is the entire point of the change.
   */
  it('returns the same hand twice for one reader-day', () => {
    const p = pool(ROTATION_POOL);
    expect(rotatingHand(p, { seed: SEED, dayNumber: 20_000 })).toEqual(
      rotatingHand(p, { seed: SEED, dayNumber: 20_000 }),
    );
  });

  it('returns a completely different hand the next day', () => {
    const p = pool(ROTATION_POOL);
    const today = rotatingHand(p, { seed: SEED, dayNumber: 20_000 });
    const tomorrow = rotatingHand(p, { seed: SEED, dayNumber: 20_001 });

    expect(today).toHaveLength(ROTATION_WINDOW);
    expect(tomorrow).toHaveLength(ROTATION_WINDOW);
    // Disjoint, not merely unequal: two of three repeating is what reads to a
    // reader as the same email again.
    expect(today.filter((name) => tomorrow.includes(name))).toEqual([]);
  });

  /**
   * One pass through the hands shows the whole pool, each newsletter once.
   *
   * This is the assertion that catches a window which cannot advance far enough
   * to reach the tail of the pool — the class of bug where one number is doing
   * two jobs and part of the list is unreachable forever.
   */
  it('covers the pool exactly once over a full cycle', () => {
    const p = pool(ROTATION_POOL);
    const seen = Array.from({ length: ROTATION_HANDS }, (_, day) =>
      rotatingHand(p, { seed: SEED, dayNumber: 20_000 + day }),
    ).flat();

    expect(seen).toHaveLength(ROTATION_POOL);
    expect(new Set(seen).size).toBe(ROTATION_POOL);
  });

  /**
   * Striding, not slicing. Hand `h` takes ranks `h`, `h + hands`,
   * `h + 2·hands`, so every send carries one top-tier, one middling and one
   * deep pick. A contiguous `pool.slice(3h, 3h+3)` would make one day's email
   * the ranker's three best and another day's its three worst — and would pass
   * every other test in this file.
   */
  it('takes one pick from each third of the ranking, every day', () => {
    const p = pool(ROTATION_POOL);
    const third = ROTATION_POOL / ROTATION_WINDOW;

    for (let day = 0; day < ROTATION_HANDS; day++) {
      const ranks = rotatingHand(p, { seed: SEED, dayNumber: 20_000 + day }).map((name) =>
        Number(name.replace('rank-', '')),
      );
      expect(ranks.map((rank) => Math.floor(rank / third))).toEqual([0, 1, 2]);
    }
  });

  it('phases two readers differently on the same day', () => {
    const p = pool(ROTATION_POOL);
    expect(rotatingHand(p, { seed: stableSeed('user-1'), dayNumber: 20_000 })).not.toEqual(
      rotatingHand(p, { seed: stableSeed('user-2'), dayNumber: 20_000 }),
    );
  });

  /**
   * The thin-pool holes, enumerated rather than hidden.
   *
   * A repeat needs `hands` to divide the send gap. `ROTATION_HANDS` is 8 —
   * larger than the 7-day maximum gap `daysOfWeek` can express — so a full pool
   * can never repeat for any schedule the product allows. Smaller pools can,
   * and this says exactly when.
   */
  it('differs for every send gap a reader can configure, at a full pool', () => {
    const p = pool(ROTATION_POOL);
    for (let gap = 1; gap <= 7; gap++) {
      const a = rotatingHand(p, { seed: SEED, dayNumber: 20_000 });
      const b = rotatingHand(p, { seed: SEED, dayNumber: 20_000 + gap });
      expect(a.filter((name) => b.includes(name))).toEqual([]);
    }
  });

  it('rotates exactly when the hand count does not divide the gap', () => {
    for (let size = 0; size <= 30; size++) {
      const p = pool(size);
      const hands = size > ROTATION_WINDOW ? Math.floor(size / ROTATION_WINDOW) : 0;

      for (let gap = 1; gap <= 7; gap++) {
        const a = rotatingHand(p, { seed: SEED, dayNumber: 20_000 });
        const b = rotatingHand(p, { seed: SEED, dayNumber: 20_000 + gap });
        const shouldDiffer = hands >= 2 && gap % hands !== 0;

        if (shouldDiffer) {
          expect(a.filter((name) => b.includes(name))).toEqual([]);
        } else {
          expect(a).toEqual(b);
        }
      }
    }
  });

  describe('thin pools degrade instead of pretending to rotate', () => {
    it('renders nothing from an empty pool', () => {
      expect(rotatingHand([], { seed: SEED, dayNumber: 20_000 })).toEqual([]);
    });

    it('returns a pool no larger than the window whole', () => {
      for (const size of [1, 2, 3]) {
        expect(rotatingHand(pool(size), { seed: SEED, dayNumber: 20_000 })).toEqual(pool(size));
      }
    });

    it('serves the top three when there is only one hand to deal', () => {
      for (const size of [4, 5]) {
        expect(rotatingHand(pool(size), { seed: SEED, dayNumber: 20_000 })).toEqual([
          'rank-0',
          'rank-1',
          'rank-2',
        ]);
      }
    });

    it('never indexes off the end of any pool', () => {
      for (let size = 0; size <= 40; size++) {
        for (let day = 0; day < 40; day++) {
          const hand = rotatingHand(pool(size), { seed: SEED, dayNumber: day });
          expect(hand.every((name) => typeof name === 'string')).toBe(true);
          expect(hand).toHaveLength(Math.min(size, ROTATION_WINDOW));
        }
      }
    });

    /** `dayNumber` is negative before 1970, and `%` keeps the sign in JS. */
    it('stays in range for a pre-epoch day number', () => {
      const hand = rotatingHand(pool(ROTATION_POOL), { seed: 0, dayNumber: -5 });
      expect(hand).toHaveLength(ROTATION_WINDOW);
      expect(hand.every((name) => name.startsWith('rank-'))).toBe(true);
    });
  });
});

describe('localDayNumber', () => {
  /**
   * **The DST vector, and the reason this is not
   * `startOfLocalDay(now, tz).getTime() / 86_400_000`.**
   *
   * BST begins on 2026-03-29, so in `Europe/London` local midnight on the 29th
   * is `2026-03-29T00:00Z` and local midnight on the 30th is
   * `2026-03-29T23:00Z` — 23 hours apart, inside one UTC day. Flooring an
   * instant would collapse both onto the same index and serve the reader the
   * same three recommendations two days running, once a year, in one of the
   * timezones most likely to hold real readers.
   *
   * Swap in the instant-flooring version and this fails.
   */
  it('advances by one across a spring-forward boundary', () => {
    const sunday = localDayNumber(new Date('2026-03-29T00:00:00Z'), 'Europe/London');
    const monday = localDayNumber(new Date('2026-03-29T23:00:00Z'), 'Europe/London');

    expect(monday - sunday).toBe(1);
  });

  it('is one number for the whole of a reader local day', () => {
    const tz = 'America/New_York';
    const morning = localDayNumber(new Date('2026-06-15T13:00:00Z'), tz);
    const evening = localDayNumber(new Date('2026-06-16T03:00:00Z'), tz);

    expect(evening).toBe(morning);
  });

  it('advances by exactly one per local day, in every timezone', () => {
    for (const tz of ['UTC', 'Asia/Tokyo', 'America/New_York', 'Pacific/Kiritimati']) {
      const first = localDayNumber(new Date('2026-06-15T12:00:00Z'), tz);
      const second = localDayNumber(new Date('2026-06-16T12:00:00Z'), tz);
      expect(second - first).toBe(1);
    }
  });

  /** Two readers an ocean apart are on different days at the same instant. */
  it('separates timezones that are on different calendar days', () => {
    const at = new Date('2026-06-15T23:00:00Z');
    expect(localDayNumber(at, 'Asia/Tokyo')).toBe(localDayNumber(at, 'UTC') + 1);
  });
});
