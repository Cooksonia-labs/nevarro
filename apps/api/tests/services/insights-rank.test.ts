import { describe, expect, it } from 'vitest';
import {
  rankStories,
  type IntelligenceItem,
  type IntelligenceStory,
} from '../../src/services/insights/feed-service.js';

function story(over: {
  id: string;
  score: number;
  category?: string | null;
  receivedAt?: string;
}): IntelligenceStory {
  const lead: IntelligenceItem = {
    issueId: over.id,
    headline: over.id,
    summary: '',
    keyPoints: [],
    entities: [],
    actionItems: [],
    category: over.category ?? null,
    importanceScore: over.score,
    subject: over.id,
    senderName: 'Sender',
    senderDomain: 'example.com',
    receivedAt: over.receivedAt ?? '2026-09-06T10:00:00.000Z',
    readTimeSeconds: null,
  };
  return { lead, alsoIn: [], senderCount: 1 };
}

describe('rankStories', () => {
  it('orders by importance when nothing is personalized', () => {
    const ranked = rankStories(
      [story({ id: 'low', score: 3 }), story({ id: 'high', score: 8 })],
      [],
    );
    expect(ranked.map((s) => s.lead.issueId)).toEqual(['high', 'low']);
  });

  it('lifts a story whose category the reader picked', () => {
    const ranked = rankStories(
      [
        story({ id: 'other', score: 5, category: 'sports' }),
        story({ id: 'mine', score: 5, category: 'finance' }),
      ],
      ['finance'],
    );
    expect(ranked[0]?.lead.issueId).toBe('mine');
  });

  it('matches interests case-insensitively', () => {
    const ranked = rankStories(
      [
        story({ id: 'other', score: 5, category: 'sports' }),
        story({ id: 'mine', score: 5, category: 'Finance' }),
      ],
      ['FINANCE'],
    );
    expect(ranked[0]?.lead.issueId).toBe('mine');
  });

  /**
   * The boost re-orders comparable stories; it must not float a trivial item
   * about a favourite topic above a major one. A reader who picked "finance"
   * should see the finance story first among equals, not instead of the news.
   */
  it('cannot outrank a whole point of importance', () => {
    const ranked = rankStories(
      [
        story({ id: 'major', score: 8, category: 'news' }),
        story({ id: 'trivial', score: 3, category: 'finance' }),
      ],
      ['finance'],
    );
    expect(ranked[0]?.lead.issueId).toBe('major');
  });

  it('breaks ties on recency', () => {
    const ranked = rankStories(
      [
        story({ id: 'older', score: 5, receivedAt: '2026-09-06T08:00:00.000Z' }),
        story({ id: 'newer', score: 5, receivedAt: '2026-09-06T11:00:00.000Z' }),
      ],
      [],
    );
    expect(ranked.map((s) => s.lead.issueId)).toEqual(['newer', 'older']);
  });

  it('leaves an uncategorised story rankable', () => {
    const ranked = rankStories([story({ id: 'none', score: 9, category: null })], ['finance']);
    expect(ranked).toHaveLength(1);
  });

  it('does not mutate the input order', () => {
    const input = [story({ id: 'low', score: 1 }), story({ id: 'high', score: 9 })];
    rankStories(input, []);
    expect(input.map((s) => s.lead.issueId)).toEqual(['low', 'high']);
  });
});
