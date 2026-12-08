import { describe, expect, it, vi } from 'vitest';
import { VARIANT_WEIGHTS } from '../src/services/recommendations/constants.js';
import {
  NO_TRENDS,
  fetchTrendScores,
  parseTrendScores,
  trendScoreFor,
} from '../src/services/recommendations/trends.js';
import type { Config } from '../src/config.js';

const config = { SEARCH_SERVICE_URL: 'https://search.example.com' } as unknown as Config;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('the trend weight never outranks the reader’s own taste', () => {
  it('is below content in every variant', () => {
    // The invariant the whole signal hangs on. A reader's measured taste must
    // beat the news cycle, or Discover becomes a headline feed that forgets what
    // they read. Stated as a test, not a comment, because "nudge the trend weight
    // up a bit" is a plausible-looking change that quietly breaks it.
    for (const [variant, weights] of Object.entries(VARIANT_WEIGHTS)) {
      expect(weights.trend, `${variant}: trend must stay below content`).toBeLessThan(
        weights.content,
      );
      expect(weights.trend, `${variant}: trend must be positive`).toBeGreaterThan(0);
    }
  });
});

describe('parseTrendScores', () => {
  it('keeps well-formed positive scores, lowercased', () => {
    const scores = parseTrendScores({ Climate: 1, crypto: 0.5 });
    expect(scores.get('climate')).toBe(1);
    expect(scores.get('crypto')).toBe(0.5);
  });

  it('clamps a score above 1 instead of trusting it', () => {
    // This crosses a service boundary. A score of 1e9 would not merely outrank
    // the reader's taste, it would erase every other term in the sum.
    expect(parseTrendScores({ climate: 1e9 }).get('climate')).toBe(1);
  });

  it('drops values that are not usable scores', () => {
    const scores = parseTrendScores({
      a: 0,
      b: -1,
      c: Number.NaN,
      d: Number.POSITIVE_INFINITY,
      e: '0.9',
      f: null,
    });
    expect(scores.size).toBe(0);
  });

  it('returns nothing for a non-object payload', () => {
    for (const bad of [null, undefined, 'x', 42, [1, 2]]) {
      expect(parseTrendScores(bad).size).toBe(0);
    }
  });
});

describe('trendScoreFor', () => {
  it('scores a candidate by its category, case-insensitively', () => {
    const trends = parseTrendScores({ climate: 0.8 });
    expect(trendScoreFor({ category: 'Climate' }, trends)).toBe(0.8);
    expect(trendScoreFor({ category: 'crypto' }, trends)).toBe(0);
    expect(trendScoreFor({ category: null }, trends)).toBe(0);
  });

  it('scores zero against an empty signal', () => {
    expect(trendScoreFor({ category: 'climate' }, NO_TRENDS)).toBe(0);
  });
});

describe('fetchTrendScores — fails closed on every degraded path', () => {
  it('returns the scores when the digest is fresh', async () => {
    const fetchImpl = vi.fn(async () => json({ status: 'ok', categories: { climate: 1 } }));
    const scores = await fetchTrendScores({
      config,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(scores.get('climate')).toBe(1);
  });

  it('discards a STALE digest rather than treating it as current', async () => {
    // The distinction the endpoint reports `status` for. Scoring a stale digest
    // would surface last week's news as this week's trend and look like it
    // worked — the failure mode is invisible, which is the dangerous kind.
    const fetchImpl = vi.fn(async () => json({ status: 'stale', categories: { climate: 1 } }));
    expect(
      (await fetchTrendScores({ config, fetchImpl: fetchImpl as unknown as typeof fetch })).size,
    ).toBe(0);
  });

  it('returns nothing when the service is unavailable, erroring, or unset', async () => {
    const cases: { label: string; impl: typeof fetch; cfg: Config }[] = [
      {
        label: 'status unavailable',
        impl: (async () =>
          json({ status: 'unavailable', categories: {} })) as unknown as typeof fetch,
        cfg: config,
      },
      {
        label: 'http 500',
        impl: (async () => json({}, 500)) as unknown as typeof fetch,
        cfg: config,
      },
      {
        label: 'body is not json',
        impl: (async () => new Response('<html>', { status: 200 })) as unknown as typeof fetch,
        cfg: config,
      },
      {
        label: 'fetch throws',
        impl: (async () => {
          throw new Error('econnrefused');
        }) as unknown as typeof fetch,
        cfg: config,
      },
      {
        label: 'no SEARCH_SERVICE_URL',
        impl: (async () =>
          json({ status: 'ok', categories: { climate: 1 } })) as unknown as typeof fetch,
        cfg: {} as unknown as Config,
      },
    ];

    for (const { label, impl, cfg } of cases) {
      const scores = await fetchTrendScores({ config: cfg, fetchImpl: impl });
      expect(scores.size, label).toBe(0);
    }
  });

  it('never calls the service when no URL is configured', async () => {
    const fetchImpl = vi.fn();
    await fetchTrendScores({
      config: {} as unknown as Config,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
