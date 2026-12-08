import { describe, expect, it } from 'vitest';
import { calcQuizResult } from '../src/lib/quiz';

describe('calcQuizResult', () => {
  it('multiplies subs by cost for the monthly spend', () => {
    const { monthlySpend } = calcQuizResult(4, 15, 0.6);
    expect(monthlySpend).toBe(60);
  });

  it('divides spend by monthly reads (subs × readPct × 4 issues) for cost per read', () => {
    // 8 subs × $7.50 = $60/mo; reads = 8 × 0.9 × 4 = 28.8; $60 / 28.8 ≈ $2.083
    const { costPerRead } = calcQuizResult(8, 7.5, 0.9);
    expect(costPerRead).toBeCloseTo(60 / (8 * 0.9 * 4), 5);
  });

  it('makes an unread subscription far more expensive per read', () => {
    const readsALot = calcQuizResult(4, 15, 0.9).costPerRead;
    const barelyReads = calcQuizResult(4, 15, 0.1).costPerRead;
    expect(barelyReads).toBeGreaterThan(readsALot);
  });

  it('returns zero cost per read when there is nothing read (no divide-by-zero)', () => {
    expect(calcQuizResult(0, 15, 0.6)).toEqual({ monthlySpend: 0, costPerRead: 0 });
    expect(calcQuizResult(4, 15, 0).costPerRead).toBe(0);
  });
});
