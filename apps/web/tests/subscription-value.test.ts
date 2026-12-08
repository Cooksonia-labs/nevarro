import { describe, expect, it } from 'vitest';
import type { SubscriptionListItem } from '@nevarro/api-client';
import {
  rankByValue,
  valueScore,
  verdictForScore,
} from '../src/components/home/subscription-value';

function sub(partial: Partial<SubscriptionListItem>): SubscriptionListItem {
  return {
    id: 'sub-1',
    senderId: 'snd-1',
    senderName: 'Sender',
    senderDomain: 'example.com',
    category: null,
    status: 'ACTIVE',
    deliverySource: 'UNKNOWN',
    deliverySourceInferred: false,
    publisherSignupUrl: null,
    monthlyCostCents: 0,
    issuesReceivedLast90Days: 10,
    issuesReadLast90Days: 5,
    issuesUnreadLast30Days: 0,
    readRate: 0.5,
    costPerReadCents: null,
    ...partial,
  };
}

describe('valueScore', () => {
  it('scores a free, well-read sub on engagement alone', () => {
    expect(valueScore(sub({ monthlyCostCents: 0, readRate: 0.9 }))).toBe(90);
  });

  it('penalises a paid sub by its cost-per-read', () => {
    // 80% read rate, but $1/read → −20.
    const s = valueScore(sub({ monthlyCostCents: 1200, readRate: 0.8, costPerReadCents: 100 }));
    expect(s).toBe(60);
  });

  it('caps the penalty for very expensive reads', () => {
    const s = valueScore(sub({ monthlyCostCents: 2000, readRate: 0.9, costPerReadCents: 1000 }));
    expect(s).toBe(90 - 35);
  });

  it('caps a paid, never-read sub low even before penalty', () => {
    const s = valueScore(sub({ monthlyCostCents: 1200, readRate: 0.4, costPerReadCents: null }));
    expect(s).toBe(15);
  });

  it('returns null (too new) for a free sub with no read signal', () => {
    expect(valueScore(sub({ monthlyCostCents: 0, readRate: null }))).toBeNull();
  });

  it('gives a paid, judged-but-unread sub a low real score, not null', () => {
    expect(
      valueScore(sub({ monthlyCostCents: 900, readRate: null, issuesReceivedLast90Days: 8 })),
    ).toBe(12);
  });
});

describe('verdictForScore', () => {
  it('maps score bands to keep / watch / cancel / new', () => {
    expect(verdictForScore(85).verdict).toBe('keep');
    expect(verdictForScore(55).verdict).toBe('watch');
    expect(verdictForScore(20).verdict).toBe('cancel');
    expect(verdictForScore(null).verdict).toBe('new');
  });
});

describe('rankByValue', () => {
  it('sorts by score desc, drops non-active, and sinks unscored to the bottom', () => {
    const ranked = rankByValue([
      sub({ id: 'a', senderName: 'Alpha', readRate: 0.3 }),
      sub({ id: 'b', senderName: 'Bravo', readRate: 0.95 }),
      sub({ id: 'c', senderName: 'Charlie', readRate: null, monthlyCostCents: 0 }),
      sub({ id: 'd', senderName: 'Delta', status: 'UNSUBSCRIBED', readRate: 1 }),
    ]);
    expect(ranked.map((r) => r.sub.id)).toEqual(['b', 'a', 'c']);
    expect(ranked.find((r) => r.sub.id === 'd')).toBeUndefined();
  });
});
