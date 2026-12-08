import { describe, expect, it } from 'vitest';
import type { Affinity } from '../../src/services/taste/affinity.js';
import { type CandidateIssue, rankInbox } from '../../src/services/taste/score-inbox.js';

const NOW = 1_700_000_000_000;

function affinity(partial: Partial<Affinity> = {}): Affinity {
  return {
    bySender: new Map(),
    byCategory: new Map(),
    negativeSenderWeight: new Map(),
    ...partial,
  };
}

function cand(
  issueId: string,
  senderId: string,
  opts: { category?: string | null; ageDays?: number; senderName?: string } = {},
): CandidateIssue {
  return {
    issueId,
    senderId,
    senderName: opts.senderName ?? senderId,
    category: opts.category ?? null,
    receivedAtMs: NOW - (opts.ageDays ?? 0) * 86_400_000,
  };
}

describe('rankInbox', () => {
  it('ranks the high-affinity sender first', () => {
    const aff = affinity({
      bySender: new Map([
        ['s1', 10],
        ['s2', 1],
      ]),
    });
    const ranked = rankInbox([cand('i2', 's2'), cand('i1', 's1')], { affinity: aff, now: NOW });
    expect(ranked[0]!.issueId).toBe('i1');
    expect(ranked[0]!.hasSignal).toBe(true);
  });

  it('excludes dismissed issues', () => {
    const aff = affinity({ bySender: new Map([['s1', 10]]) });
    const ranked = rankInbox([cand('i1', 's1'), cand('i2', 's1')], {
      affinity: aff,
      dismissedIssueIds: new Set(['i1']),
      now: NOW,
    });
    expect(ranked.map((r) => r.issueId)).toEqual(['i2']);
  });

  it('flags cold start (recency only, no taste signal)', () => {
    const ranked = rankInbox([cand('i1', 's1', { ageDays: 0 })], {
      affinity: affinity(),
      now: NOW,
    });
    expect(ranked[0]!.hasSignal).toBe(false);
  });

  it('uses CF similarity when realtime affinity is absent', () => {
    const ranked = rankInbox([cand('i1', 's1'), cand('i2', 's2')], {
      affinity: affinity(),
      cfBySender: new Map([
        ['s2', 0.9],
        ['s1', 0.1],
      ]),
      now: NOW,
    });
    expect(ranked[0]!.issueId).toBe('i2');
    expect(ranked[0]!.hasSignal).toBe(true);
  });

  it('penalizes senders the user keeps archiving', () => {
    const aff = affinity({
      bySender: new Map([
        ['s1', 5],
        ['s2', 5],
      ]),
      negativeSenderWeight: new Map([['s1', 4]]),
    });
    const ranked = rankInbox([cand('i1', 's1'), cand('i2', 's2')], { affinity: aff, now: NOW });
    expect(ranked[0]!.issueId).toBe('i2');
  });

  it('explains the pick with the dominant signal', () => {
    const aff = affinity({ bySender: new Map([['s1', 10]]) });
    const ranked = rankInbox([cand('i1', 's1', { senderName: 'Stratechery' })], {
      affinity: aff,
      now: NOW,
    });
    expect(ranked[0]!.reason).toMatch(/Stratechery/);
  });
});
