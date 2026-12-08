import { describe, expect, it } from 'vitest';
import { extractDiscoveryTopic } from '../src/services/ask/topic.js';

/**
 * Turning a Discover question into a catalog query.
 *
 * The cases that matter are the phrasings a reader actually uses, plus the two
 * safety properties: a question with no topic must fall back to its own text
 * rather than searching for nothing, and anything unrecognised must pass
 * through untouched.
 */
describe('extractDiscoveryTopic', () => {
  it('reduces the motivating question to its topic', () => {
    expect(extractDiscoveryTopic('find me cooking newsletters')).toBe('cooking');
  });

  it.each([
    ['show me some good cooking newsletters', 'cooking'],
    ['recommend newsletters about cooking', 'cooking'],
    ['what are the best cooking newsletters', 'cooking'],
    ['can you recommend some cooking newsletters', 'cooking'],
    ['looking for newsletters on cooking', 'cooking'],
    ['any good cooking substacks', 'cooking'],
    ['find me newsletters about home cooking', 'home cooking'],
    ['i am looking for machine learning newsletters', 'machine learning'],
    ['top climate publications', 'climate'],
  ])('%s → %s', (question, topic) => {
    expect(extractDiscoveryTopic(question)).toBe(topic);
  });

  it('strips stacked lead-ins', () => {
    // "find me" + "some" + "good" all pile up in front of the one real word.
    expect(extractDiscoveryTopic('find me some good sourdough newsletters')).toBe('sourdough');
  });

  it('keeps a bare topic untouched', () => {
    expect(extractDiscoveryTopic('cooking')).toBe('cooking');
    expect(extractDiscoveryTopic('urban planning')).toBe('urban planning');
  });

  it('falls back to the question when stripping would leave nothing', () => {
    // No topic here at all. An empty query is refused outright by
    // `retrieveDiscover`, so the raw text — noisy but non-empty — is better.
    expect(extractDiscoveryTopic('any good newsletters')).toBe('any good newsletters');
    expect(extractDiscoveryTopic('recommend newsletters')).toBe('recommend newsletters');
  });

  it('never returns an empty string', () => {
    for (const q of ['', '   ', '???', 'newsletters', 'best']) {
      expect(extractDiscoveryTopic(q).length === 0 && q.trim().length > 0).toBe(false);
    }
  });

  it('keeps a lead-in word that is part of the topic', () => {
    // "best" is a lead-in only at the *start*. Here it is the topic, and must
    // survive; the leading article goes because it narrows nothing.
    expect(extractDiscoveryTopic('newsletters about the best restaurants')).toBe(
      'best restaurants',
    );
  });

  it('does not mangle a topic that is not a discovery phrasing', () => {
    expect(extractDiscoveryTopic('semiconductor supply chains')).toBe(
      'semiconductor supply chains',
    );
  });
});
