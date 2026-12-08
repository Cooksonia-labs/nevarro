import { describe, expect, it } from 'vitest';
import { UserIssueEventType } from '@prisma/client';
import { applyFeedback, buildAffinity } from '../../src/services/taste/affinity.js';

describe('buildAffinity', () => {
  it('weights senders/categories by event type and tracks negatives', () => {
    const a = buildAffinity([
      { senderId: 's1', category: 'Tech', eventType: UserIssueEventType.READ, readingSeconds: 120 },
      {
        senderId: 's1',
        category: 'Tech',
        eventType: UserIssueEventType.SAVED,
        readingSeconds: null,
      },
      {
        senderId: 's2',
        category: 'News',
        eventType: UserIssueEventType.OPENED,
        readingSeconds: null,
      },
      {
        senderId: 's2',
        category: 'News',
        eventType: UserIssueEventType.ARCHIVED,
        readingSeconds: null,
      },
    ]);
    expect(a.bySender.get('s1')).toBe(3 + 5); // READ(>30s)=3 + SAVED=5
    expect(a.bySender.get('s2')).toBe(1); // OPENED=1
    expect(a.byCategory.get('Tech')).toBe(8);
    expect(a.negativeSenderWeight.get('s2')).toBe(1); // ARCHIVED
  });

  it('degrades a short READ to OPENED weight', () => {
    const a = buildAffinity([
      { senderId: 's1', category: null, eventType: UserIssueEventType.READ, readingSeconds: 5 },
    ]);
    expect(a.bySender.get('s1')).toBe(1);
  });

  it('applyFeedback boosts up-votes and penalizes down-votes', () => {
    const a = buildAffinity([]);
    applyFeedback(a, [
      { senderId: 's1', verdict: 'up' },
      { senderId: 's2', verdict: 'down' },
    ]);
    expect(a.bySender.get('s1')).toBe(4);
    expect(a.negativeSenderWeight.get('s2')).toBe(3);
  });
});
