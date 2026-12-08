import { describe, expect, it } from 'vitest';
import type { SavingsSummary, StatsResponse } from '@nevarro/api-client';
import { markMilestoneSeen, nextUnseenMilestone } from '../src/lib/delight/milestones';

function stats(reading: Partial<StatsResponse['reading']>): StatsResponse {
  return {
    spend: {
      totalMonthlyCostCents: 0,
      paidMonthlyCostCents: 0,
      paidCount: 0,
      freeCount: 0,
      breakdown: [],
    },
    reading: {
      issuesReadThisMonth: 0,
      averageReadTimeSeconds: null,
      longestStreakDays: 0,
      currentStreakDays: 0,
      ...reading,
    },
    topSenders: [],
    hasAnyData: true,
  };
}

function savings(totalSavedCents: number): SavingsSummary {
  return { totalSavedCents, cancelCount: 1 };
}

describe('milestones', () => {
  it('returns null when nothing is achieved', () => {
    expect(nextUnseenMilestone({ stats: stats({}) })).toBeNull();
  });

  it('fires the reads milestone at 100', () => {
    expect(nextUnseenMilestone({ stats: stats({ issuesReadThisMonth: 100 }) })?.id).toBe(
      'reads-100',
    );
  });

  it('fires the streak milestone at 7 days', () => {
    expect(nextUnseenMilestone({ stats: stats({ currentStreakDays: 7 }) })?.id).toBe('streak-7');
  });

  it('fires the savings milestone at $20 saved', () => {
    expect(nextUnseenMilestone({ stats: stats({}), savings: savings(2000) })?.id).toBe(
      'savings-20',
    );
  });

  it('does not fire the savings milestone below $20', () => {
    expect(nextUnseenMilestone({ stats: stats({}), savings: savings(1999) })).toBeNull();
  });

  it('does not fire the savings milestone when savings has not loaded', () => {
    expect(nextUnseenMilestone({ stats: stats({}), savings: null })).toBeNull();
    expect(nextUnseenMilestone({ stats: stats({}) })).toBeNull();
  });

  it('does not re-fire a milestone that was already seen', () => {
    const input = { stats: stats({ currentStreakDays: 9 }) };
    expect(nextUnseenMilestone(input)?.id).toBe('streak-7');
    markMilestoneSeen('streak-7');
    expect(nextUnseenMilestone(input)).toBeNull();
  });

  it('tolerates malformed input without throwing', () => {
    expect(nextUnseenMilestone({ stats: {} as StatsResponse })).toBeNull();
  });
});
