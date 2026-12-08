import { describe, expect, it } from 'vitest';
import {
  contentScoreFor,
  type UserContext,
} from '../../src/services/recommendations/hybrid-ranker.js';

function ctx(partial: Partial<UserContext> = {}): UserContext {
  return {
    subscribedSenderIds: new Set(),
    subscribedCategories: new Set(),
    downVotedSenderIds: new Set(),
    declaredCategories: new Set(),
    categoryAffinity: new Map(),
    variant: 'CONTROL',
    ...partial,
  };
}

function sender(category: string | null) {
  return { id: 's', fromName: '', fromEmail: '', domain: '', category };
}

describe('contentScoreFor (shared taste model)', () => {
  it('is 0 for an unknown category', () => {
    expect(contentScoreFor(sender(null), ctx())).toBe(0);
  });

  it('scores a devoured category at full weight', () => {
    const c = ctx({
      subscribedCategories: new Set(['Tech']),
      categoryAffinity: new Map([['Tech', 1]]),
    });
    expect(contentScoreFor(sender('Tech'), c)).toBe(1);
  });

  it('gives a 0.5 floor for a subscribed-but-unread category', () => {
    const c = ctx({ subscribedCategories: new Set(['News']) });
    expect(contentScoreFor(sender('News'), c)).toBe(0.5);
  });

  it('ranks a read-heavy category above a subscribed-only one', () => {
    const c = ctx({
      subscribedCategories: new Set(['News']),
      categoryAffinity: new Map([['Tech', 0.9]]),
    });
    expect(contentScoreFor(sender('Tech'), c)).toBeGreaterThan(contentScoreFor(sender('News'), c));
  });
});
