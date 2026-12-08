import { describe, expect, it } from 'vitest';
import {
  buildEditionsBlock,
  buildReviewSystemPrompt,
  buildReviewUserMessage,
  MAX_TOPICS,
} from '../../src/services/stack-review/prompt.js';
import { buildReviewRequest, REVIEW_MAX_TOKENS } from '../../src/services/stack-review/service.js';
import type { CorpusEdition } from '../../src/services/stack-review/types.js';
import { testConfig } from '../helpers/test-server.js';

function edition(over: Partial<CorpusEdition['citation']>, content: string): CorpusEdition {
  return {
    citation: {
      issueId: 'i1',
      subject: 'A subject',
      senderId: 's1',
      senderName: 'A newsletter',
      domain: 'example.com',
      snippet: '',
      origin: 'library',
      ...over,
    },
    content,
  };
}

const EDITIONS: CorpusEdition[] = [
  edition(
    {
      senderName: 'Stratechery',
      subject: 'The Local Turn',
      receivedAt: '2026-07-27T09:00:00.000Z',
    },
    'On-device inference is now cheap enough to ship.',
  ),
  edition({ senderName: 'Platformer', subject: 'Small models' }, 'Small models had a big week.'),
];

describe('buildReviewSystemPrompt', () => {
  const prompt = buildReviewSystemPrompt();

  it('states the grounding rule — no outside knowledge', () => {
    expect(prompt).toMatch(/ONLY from the numbered Editions/);
    expect(prompt).toMatch(/Never use outside knowledge/);
  });

  it('forbids inventing a trend when there is nothing to report', () => {
    // The failure mode that would make this feature untrustworthy.
    expect(prompt).toMatch(/Never invent a trend/);
    expect(prompt).toMatch(/empty `topics` array/);
  });

  it('states the topic cap that parse.ts also enforces', () => {
    expect(prompt).toContain(`at most ${MAX_TOPICS} topics`);
  });

  it('documents all four trend values', () => {
    for (const trend of ['new', 'rising', 'steady', 'falling']) {
      expect(prompt).toContain(`"${trend}"`);
    }
  });

  it('asks for bare JSON, since the parser has to find an object', () => {
    expect(prompt).toMatch(/ONLY a JSON object/);
    expect(prompt).toMatch(/no code fence/);
  });
});

describe('buildEditionsBlock', () => {
  it('numbers editions from 1, matching the citation indices parse.ts expects', () => {
    const block = buildEditionsBlock(EDITIONS);
    expect(block).toContain('[1] Stratechery — The Local Turn');
    expect(block).toContain('[2] Platformer — Small models');
    expect(block).not.toContain('[0]');
  });

  it('includes the edition date when known, so the model can judge recency', () => {
    expect(buildEditionsBlock(EDITIONS)).toContain('(2026-07-27)');
  });

  it('includes each edition body', () => {
    expect(buildEditionsBlock(EDITIONS)).toContain('On-device inference is now cheap enough');
  });

  it('says so explicitly when there are no editions', () => {
    expect(buildEditionsBlock([])).toBe('Editions: (none)');
  });
});

describe('buildReviewUserMessage', () => {
  it("passes last week's topics so the model can judge movement", () => {
    const msg = buildReviewUserMessage({
      stackTitle: 'Tech reading',
      editions: EDITIONS,
      previousTopics: ['on-device AI', 'iPhone 18'],
    });
    expect(msg).toContain('Stack: Tech reading');
    expect(msg).toContain("Previously (last week's topics): on-device AI, iPhone 18");
  });

  it('tells the model there is no baseline on a first review', () => {
    // Without this the model would guess at trends it cannot know.
    const msg = buildReviewUserMessage({
      stackTitle: 'New stack',
      editions: EDITIONS,
      previousTopics: [],
    });
    expect(msg).toMatch(/no earlier review/);
    expect(msg).toMatch(/every topic is "new"/);
  });
});

describe('buildReviewRequest', () => {
  const request = buildReviewRequest(testConfig, {
    stackTitle: 'Tech',
    editions: EDITIONS,
    previousTopics: [],
  });

  it('uses the configured Ask model and the review token cap', () => {
    expect(request.model).toBe(testConfig.ANTHROPIC_ASK_MODEL);
    expect(request.maxOutputTokens).toBe(REVIEW_MAX_TOKENS);
  });

  // A review renders all at once. `generate` is the non-streaming path, and the
  // provider omits `stream` from the wire body entirely on it — asserted in
  // anthropic-provider.test.ts, since the wire shape now lives there.
  it('names the stack-review feature so the provider picks the right path', () => {
    expect(request.feature).toBe('stack-review');
  });

  it('sends the grounding contract as the system prompt and one user turn', () => {
    expect(request.system).toBe(buildReviewSystemPrompt());
    expect(request.messages).toHaveLength(1);
    expect(request.messages[0]?.role).toBe('user');
  });
});
