import { describe, expect, it } from 'vitest';
import {
  createFixedWindowLimiter,
  MAX_SATURATED_KEYS,
  MAX_TRACKED_KEYS,
} from '../src/utils/fixed-window.js';

/**
 * The limiter's bookkeeping map is the one unbounded structure sitting in front
 * of every route, so it has to hold under the traffic it exists to survive.
 *
 * The original sweep only dropped *expired* windows. That bounds the honest
 * case — a stable set of clients whose windows keep rolling over — and does
 * nothing at all for the hostile one: a spray of distinct keys inside a single
 * window has nothing to expire, so the map grew without limit while every
 * request past the threshold paid for a full O(n) rebuild of it. An IPv6 source
 * range supplies as many distinct keys as an attacker wants.
 */
describe('createFixedWindowLimiter', () => {
  it('bounds the key map against a spray of distinct never-expiring keys', () => {
    const limiter = createFixedWindowLimiter(10, 60);

    // Every call at the same instant: nothing can expire, so eviction is the
    // only thing that can keep this bounded.
    const now = 1_000;
    for (let i = 0; i < MAX_TRACKED_KEYS * 3; i += 1) {
      limiter.allow(`key-${i}`, now);
    }

    expect(limiter.size()).toBeLessThanOrEqual(MAX_TRACKED_KEYS);
  });

  it('still limits a key that survives eviction', () => {
    const limiter = createFixedWindowLimiter(3, 60);
    const now = 1_000;

    // Recent keys are kept, so a caller hammering us stays counted.
    expect(limiter.allow('hot', now)).toBe(true);
    expect(limiter.allow('hot', now)).toBe(true);
    expect(limiter.allow('hot', now)).toBe(true);
    expect(limiter.allow('hot', now)).toBe(false);
  });

  it('evicts oldest-first, so the most recent callers keep their windows', () => {
    // A limit of 2 and one call each: every key is tracked but none is over
    // its limit, which is the only kind of key eviction may forget.
    const limiter = createFixedWindowLimiter(2, 60);

    for (let i = 0; i < MAX_TRACKED_KEYS + 100; i += 1) {
      limiter.allow(`key-${i}`, 1_000 + i);
    }

    // The newest key is still tracked: its second call is its last.
    const newest = `key-${MAX_TRACKED_KEYS + 99}`;
    const t = 1_000 + MAX_TRACKED_KEYS + 99;
    expect(limiter.allow(newest, t)).toBe(true);
    expect(limiter.allow(newest, t)).toBe(false);

    // The oldest was evicted, so it starts a fresh window — the deliberate
    // trade for an under-limit key: it can regain at most `limit - 1` calls.
    expect(limiter.allow('key-0', t)).toBe(true);
    expect(limiter.allow('key-0', t)).toBe(true);
    expect(limiter.allow('key-0', t)).toBe(false);
  });

  // F-29. The per-account login ceiling was a cache entry: spraying fresh keys
  // pushed `email:victim` out of the map and its failed-login count began again.
  describe('an over-limit key survives eviction (F-29)', () => {
    it('keeps refusing a blocked key after a spray evicts it', () => {
      const limiter = createFixedWindowLimiter(10, 60);
      let t = 1_000;
      for (let i = 0; i < 10; i += 1) expect(limiter.allow('email:victim', t)).toBe(true);
      expect(limiter.allow('email:victim', t)).toBe(false);

      // Push it out of the main map.
      for (let i = 0; i < MAX_TRACKED_KEYS + 500; i += 1) {
        t += 0.001;
        limiter.allow(`email:spray-${i}`, t);
      }
      expect(limiter.size()).toBeLessThanOrEqual(MAX_TRACKED_KEYS);

      expect(limiter.allow('email:victim', t)).toBe(false);
    });

    it('lets the blocked key back in once its own window ends', () => {
      const limiter = createFixedWindowLimiter(2, 60);
      limiter.allow('k', 0);
      limiter.allow('k', 0);
      for (let i = 0; i < MAX_TRACKED_KEYS + 10; i += 1) limiter.allow(`s-${i}`, 1);
      expect(limiter.allow('k', 30_000)).toBe(false);
      expect(limiter.allow('k', 60_000)).toBe(true);
    });

    it('does not extend the block when refused calls keep arriving', () => {
      const limiter = createFixedWindowLimiter(2, 60);
      limiter.allow('k', 0);
      limiter.allow('k', 0);
      for (let i = 0; i < MAX_TRACKED_KEYS + 10; i += 1) limiter.allow(`s-${i}`, 1);
      expect(limiter.allow('k', 59_000)).toBe(false);
      expect(limiter.allow('k', 60_000)).toBe(true);
    });

    it('bounds the over-limit map too', () => {
      const limiter = createFixedWindowLimiter(1, 60);
      for (let i = 0; i < MAX_SATURATED_KEYS * 2; i += 1) limiter.allow(`k-${i}`, 1_000);
      expect(limiter.saturatedSize()).toBeLessThanOrEqual(MAX_SATURATED_KEYS);
    });

    it('drops expired over-limit entries on the sweep', () => {
      const limiter = createFixedWindowLimiter(1, 60);
      for (let i = 0; i < 100; i += 1) limiter.allow(`k-${i}`, 1_000);
      expect(limiter.saturatedSize()).toBe(100);
      limiter.allow('later', 1_000 + 60_000 + 1);
      expect(limiter.saturatedSize()).toBeLessThan(100);
    });

    it('forgets everything on reset', () => {
      const limiter = createFixedWindowLimiter(1, 60);
      limiter.allow('k', 0);
      limiter.reset();
      expect(limiter.saturatedSize()).toBe(0);
      expect(limiter.allow('k', 0)).toBe(true);
    });
  });

  it('drops expired windows rather than evicting live ones', () => {
    const limiter = createFixedWindowLimiter(5, 60);

    for (let i = 0; i < 100; i += 1) limiter.allow(`key-${i}`, 1_000);
    expect(limiter.size()).toBe(100);

    // One call a full window later: the 100 stale entries are collectable.
    limiter.allow('later', 1_000 + 60_000 + 1);
    expect(limiter.size()).toBeLessThan(100);
  });

  it('rolls a key over into a fresh window once its own window elapses', () => {
    const limiter = createFixedWindowLimiter(2, 60);

    expect(limiter.allow('k', 0)).toBe(true);
    expect(limiter.allow('k', 0)).toBe(true);
    expect(limiter.allow('k', 0)).toBe(false);
    expect(limiter.allow('k', 60_000)).toBe(true);
  });
});
