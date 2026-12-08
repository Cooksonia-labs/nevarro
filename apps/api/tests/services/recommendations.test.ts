import { describe, expect, it } from 'vitest';
import { UserIssueEventType } from '@prisma/client';
import {
  embedUsers,
  toPgVectorLiteral,
  weightForEvent,
} from '../../src/services/recommendations/cf-engine.js';
import { interleave } from '../../src/services/recommendations/hybrid-ranker.js';

describe('weightForEvent', () => {
  it('returns 1 for OPENED', () => {
    expect(weightForEvent(UserIssueEventType.OPENED, null)).toBe(1);
  });

  it('returns 3 for READ above the 30s threshold', () => {
    expect(weightForEvent(UserIssueEventType.READ, 31)).toBe(3);
  });

  it('degrades to 1 for READ at or below the 30s threshold', () => {
    expect(weightForEvent(UserIssueEventType.READ, 30)).toBe(1);
    expect(weightForEvent(UserIssueEventType.READ, null)).toBe(1);
  });

  it('returns 5 for SAVED and 8 for SHARED', () => {
    expect(weightForEvent(UserIssueEventType.SAVED, null)).toBe(5);
    expect(weightForEvent(UserIssueEventType.SHARED, null)).toBe(8);
  });

  it('returns 0 for non-positive events', () => {
    expect(weightForEvent(UserIssueEventType.SNOOZED, null)).toBe(0);
    expect(weightForEvent(UserIssueEventType.ARCHIVED, null)).toBe(0);
    expect(weightForEvent(UserIssueEventType.UNSUBSCRIBED, null)).toBe(0);
  });
});

describe('embedUsers', () => {
  it('projects rows onto the supplied basis, dropping unknown senders', () => {
    const basis = ['sA', 'sB', 'sC'];
    const out = embedUsers(
      [
        { userId: 'u1', senderId: 'sA', weight: 5 },
        { userId: 'u1', senderId: 'sB', weight: 3 },
        { userId: 'u1', senderId: 'sZZ-unknown', weight: 8 },
        { userId: 'u2', senderId: 'sC', weight: 1 },
      ],
      basis,
    );
    expect(Array.from(out.get('u1')!)).toEqual([5, 3, 0]);
    expect(Array.from(out.get('u2')!)).toEqual([0, 0, 1]);
    expect(out.has('sZZ-unknown' as never)).toBe(false);
  });

  it('returns no entry for users with zero matching senders', () => {
    const out = embedUsers([{ userId: 'u1', senderId: 'unknown', weight: 5 }], ['sA']);
    expect(out.has('u1')).toBe(false);
  });
});

describe('toPgVectorLiteral', () => {
  it('serialises floats in the pgvector text format', () => {
    expect(toPgVectorLiteral(new Float32Array([0, 1.5, -2]))).toBe('[0,1.5,-2]');
  });
});

describe('interleave', () => {
  const sender = { id: '', fromName: '', fromEmail: '', domain: '', category: null };
  const algo = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      senderId: `a${i}`,
      sender: { ...sender, id: `a${i}` },
      isEditorial: false as const,
      editorialBlurb: null,
      score: 1 - i * 0.01,
      components: { cf: 0, content: 0, editorial: 0, popularity: 0, trend: 0 },
    }));
  const editorial = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      senderId: `e${i}`,
      sender: { ...sender, id: `e${i}` },
      isEditorial: true as const,
      editorialBlurb: 'blurb',
      score: 0.5,
      components: { cf: 0, content: 0, editorial: 1, popularity: 0, trend: 0 },
    }));

  it('places editorial picks at every 4th slot (0-indexed: 3, 7, 11)', () => {
    const out = interleave(algo(20), editorial(5), 12, 4);
    expect(out.map((r) => (r.isEditorial ? 'E' : 'A')).join('')).toBe('AAAEAAAEAAAE');
  });

  it('falls back to algorithmic when editorial pool runs out', () => {
    const out = interleave(algo(20), editorial(1), 10, 4);
    expect(out.filter((r) => r.isEditorial)).toHaveLength(1);
    expect(out).toHaveLength(10);
  });

  it('drops back to remaining editorial when algorithmic runs out', () => {
    const out = interleave(algo(2), editorial(3), 6, 4);
    expect(out.map((r) => (r.isEditorial ? 'E' : 'A')).join('')).toBe('AAEEE');
  });

  it('caps at limit', () => {
    expect(interleave(algo(100), editorial(100), 5, 4)).toHaveLength(5);
  });
});
