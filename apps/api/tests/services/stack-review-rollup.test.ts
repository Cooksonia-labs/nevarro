import { describe, expect, it } from 'vitest';
import { buildRollup, type RollupInput } from '../../src/services/stack-review/rollup.js';
import type {
  ReviewCitation,
  ReviewTopic,
  StackReviewDto,
  TopicTrend,
} from '../../src/services/stack-review/types.js';

/**
 * The rollup is a pure view of the per-stack reviews, so the invariant worth
 * protecting is that it can never assert something the cards below it don't.
 */

function citation(senderId: string): ReviewCitation {
  return {
    issueId: `issue-${senderId}`,
    subject: 'An edition',
    senderId,
    senderName: senderId,
    domain: `${senderId}.com`,
    snippet: '',
    origin: 'library',
  };
}

function topic(label: string, trend: TopicTrend, sourceIndices: number[]): ReviewTopic {
  return {
    label,
    trend,
    sourceIndices,
    mentions: sourceIndices.length,
    newsletterCount: sourceIndices.length,
  };
}

function stack(
  stackId: string,
  stackTitle: string,
  topics: ReviewTopic[],
  senders: string[],
  over: Partial<StackReviewDto> = {},
): RollupInput {
  return {
    stackId,
    stackTitle,
    review: {
      stackId,
      windowStart: '2026-07-27T00:00:00.000Z',
      topics,
      narrative: `${stackTitle} narrative.`,
      citations: senders.map(citation),
      editionCount: senders.length,
      generatedAt: '2026-07-27T09:00:00.000Z',
      ...over,
    },
  };
}

describe('buildRollup', () => {
  it('ranks a topic spanning more stacks above one with more mentions in a single stack', () => {
    const inputs = [
      stack('s1', 'Tech', [topic('AI', 'rising', [0])], ['alpha']),
      stack('s2', 'Finance', [topic('AI', 'steady', [0])], ['beta']),
      stack(
        's3',
        'Design',
        [topic('typography', 'rising', [0, 1, 2, 3])],
        ['gamma', 'delta', 'eps', 'zeta'],
      ),
    ];
    const rollup = buildRollup(inputs);
    expect(rollup.topics[0]?.label).toBe('AI');
    expect(rollup.topics[0]?.stackCount).toBe(2);
    expect(rollup.topics[1]?.label).toBe('typography');
  });

  it('merges labels differing by case or spacing into one chip', () => {
    const inputs = [
      stack('s1', 'Tech', [topic('AI agents', 'new', [0])], ['alpha']),
      stack('s2', 'Finance', [topic('ai   agents', 'rising', [0])], ['beta']),
    ];
    const rollup = buildRollup(inputs);
    expect(rollup.topics).toHaveLength(1);
    expect(rollup.topics[0]?.stackCount).toBe(2);
  });

  it('counts the same newsletter in two stacks as one newsletter', () => {
    // `alpha` is in both stacks talking about AI — that's one newsletter, and a
    // naive sum of per-stack newsletterCount would say two.
    const inputs = [
      stack('s1', 'Tech', [topic('AI', 'rising', [0])], ['alpha']),
      stack('s2', 'Reading', [topic('AI', 'rising', [0])], ['alpha']),
    ];
    expect(buildRollup(inputs).topics[0]?.newsletterCount).toBe(1);
  });

  it('promotes the strongest trend across stacks', () => {
    const inputs = [
      stack('s1', 'Tech', [topic('AI', 'falling', [0])], ['alpha']),
      stack('s2', 'Finance', [topic('AI', 'rising', [0])], ['beta']),
    ];
    expect(buildRollup(inputs).topics[0]?.trend).toBe('rising');
  });

  it('borrows the narrative from the stack that owns the top topic', () => {
    const inputs = [
      stack('s1', 'Quiet', [topic('typography', 'steady', [0])], ['alpha']),
      stack('s2', 'Loud', [topic('AI', 'rising', [0])], ['beta']),
      stack('s3', 'Also loud', [topic('AI', 'rising', [0])], ['gamma']),
    ];
    const rollup = buildRollup(inputs);
    expect(rollup.topics[0]?.label).toBe('AI');
    // Whichever stack it comes from, it must be a narrative that actually
    // mentions the top topic — never the unrelated "Quiet" one.
    expect(rollup.narrative).not.toBe('Quiet narrative.');
    expect(['Loud narrative.', 'Also loud narrative.']).toContain(rollup.narrative);
  });

  it('prefers the shorter spelling when variants tie', () => {
    const inputs = [
      stack('s1', 'A', [topic('iPhone 18', 'new', [0])], ['alpha']),
      stack('s2', 'B', [topic('the iPhone 18 launch', 'new', [0])], ['beta']),
    ];
    expect(buildRollup(inputs).topics[0]?.label).toBe('iPhone 18');
  });

  it('reports the OLDEST generation as the "as of" time', () => {
    // The panel must not look fresher than its stalest contributing review.
    const inputs = [
      stack('s1', 'A', [topic('AI', 'new', [0])], ['alpha'], {
        generatedAt: '2026-07-29T18:00:00.000Z',
      }),
      stack('s2', 'B', [topic('AI', 'new', [0])], ['beta'], {
        generatedAt: '2026-07-27T06:00:00.000Z',
      }),
    ];
    expect(buildRollup(inputs).generatedAt).toBe('2026-07-27T06:00:00.000Z');
  });

  it('counts only stacks that actually contributed a topic', () => {
    const inputs = [
      stack('s1', 'Tech', [topic('AI', 'new', [0])], ['alpha']),
      stack('s2', 'Empty', [], ['beta']),
    ];
    const rollup = buildRollup(inputs);
    expect(rollup.stackCount).toBe(1);
    // editionCount still spans everything retrieved, contributing or not.
    expect(rollup.editionCount).toBe(2);
  });

  it('returns an empty rollup when no stack had a topic', () => {
    const rollup = buildRollup([stack('s1', 'Quiet', [], ['alpha'])]);
    expect(rollup.topics).toEqual([]);
    expect(rollup.narrative).toBe('');
    expect(rollup.stackCount).toBe(0);
  });

  it('handles no stacks at all', () => {
    const rollup = buildRollup([]);
    expect(rollup.topics).toEqual([]);
    expect(rollup.stackCount).toBe(0);
    expect(rollup.generatedAt).toBeNull();
  });

  it('carries no source indices, since they are meaningless merged across stacks', () => {
    const inputs = [stack('s1', 'Tech', [topic('AI', 'rising', [0, 1])], ['alpha', 'beta'])];
    expect(buildRollup(inputs).topics[0]?.sourceIndices).toEqual([]);
  });

  it('ignores a topic index that does not resolve to a citation', () => {
    // Defence in depth: parse.ts already drops these, but the rollup reads
    // persisted JSON that could predate a schema change.
    const inputs = [stack('s1', 'Tech', [topic('AI', 'rising', [0, 99])], ['alpha'])];
    expect(buildRollup(inputs).topics[0]?.newsletterCount).toBe(1);
  });
});
