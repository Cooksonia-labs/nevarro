import { describe, expect, it } from 'vitest';
import { parseInsight } from '../../src/services/insights/parse.js';
import {
  buildInsightSystemPrompt,
  buildInsightUserMessage,
  INSIGHT_CATEGORIES,
  MAX_BODY_CHARS,
} from '../../src/services/insights/prompt.js';

/**
 * Model output is untrusted input. This suite is deliberately adversarial: every
 * case here is something a real model does on a bad day.
 */

const GOOD = JSON.stringify({
  headline: 'Boeing moves 737 fuselage work to a second supplier',
  summary:
    'Boeing is shifting part of its 737 fuselage production to a second supplier after two quarters of delivery misses. The change affects roughly 15% of output from Q3.',
  importance_score: 8,
  category: 'business',
  key_points: ['Roughly 15% of fuselage output moves in Q3', 'Spirit AeroSystems keeps the rest'],
  entities: ['Boeing', 'Spirit AeroSystems'],
  action_items: [],
});

describe('parseInsight', () => {
  it('parses a well-formed response', () => {
    const insight = parseInsight(GOOD);
    expect(insight).not.toBeNull();
    expect(insight!.importanceScore).toBe(8);
    expect(insight!.category).toBe('business');
    expect(insight!.keyPoints).toHaveLength(2);
    expect(insight!.entities).toEqual(['Boeing', 'Spirit AeroSystems']);
    expect(insight!.actionItems).toEqual([]);
  });

  it('digs the object out of a code fence', () => {
    expect(parseInsight(`Here you go:\n\n\`\`\`json\n${GOOD}\n\`\`\``)).not.toBeNull();
  });

  it('digs the object out of surrounding prose', () => {
    expect(parseInsight(`Sure! ${GOOD} Let me know if you want more.`)).not.toBeNull();
  });

  it('returns null for anything that is not object-shaped', () => {
    expect(parseInsight('')).toBeNull();
    expect(parseInsight('I could not read that newsletter.')).toBeNull();
    expect(parseInsight('{ not json at all')).toBeNull();
    expect(parseInsight('[1,2,3]')).toBeNull();
  });

  it('treats an empty summary as a FAILED generation, not an empty insight', () => {
    // The distinction matters: null lets the worker retry, whereas persisting a
    // blank insight would render an empty card forever.
    expect(parseInsight(JSON.stringify({ ...JSON.parse(GOOD), summary: '' }))).toBeNull();
    expect(parseInsight(JSON.stringify({ ...JSON.parse(GOOD), summary: '   ' }))).toBeNull();
    expect(parseInsight(JSON.stringify({ importance_score: 7 }))).toBeNull();
  });

  it('clamps an out-of-range score instead of discarding the generation', () => {
    const over = parseInsight(JSON.stringify({ ...JSON.parse(GOOD), importance_score: 99 }));
    expect(over!.importanceScore).toBe(10);
    const under = parseInsight(JSON.stringify({ ...JSON.parse(GOOD), importance_score: -5 }));
    expect(under!.importanceScore).toBe(0);
    const fractional = parseInsight(JSON.stringify({ ...JSON.parse(GOOD), importance_score: 6.6 }));
    expect(fractional!.importanceScore).toBe(7);
  });

  it('falls back to mid-scale for a non-numeric score rather than a flattering high', () => {
    const worded = parseInsight(JSON.stringify({ ...JSON.parse(GOOD), importance_score: 'high' }));
    expect(worded!.importanceScore).toBe(4);
    const missing = parseInsight(
      JSON.stringify({ ...JSON.parse(GOOD), importance_score: undefined }),
    );
    expect(missing!.importanceScore).toBe(4);
  });

  it('accepts a numeric string, which models emit routinely', () => {
    const insight = parseInsight(JSON.stringify({ ...JSON.parse(GOOD), importance_score: '8' }));
    expect(insight!.importanceScore).toBe(8);
  });

  it('rejects an invented category and falls back to "other"', () => {
    const invented = parseInsight(
      JSON.stringify({ ...JSON.parse(GOOD), category: 'aerospace-supply-chain' }),
    );
    expect(invented!.category).toBe('other');
    // …but keeps a real one from the shared taxonomy.
    for (const category of INSIGHT_CATEGORIES) {
      const ok = parseInsight(JSON.stringify({ ...JSON.parse(GOOD), category }));
      expect(ok!.category).toBe(category);
    }
  });

  it('caps runaway lists rather than rendering thirty bullets', () => {
    const insight = parseInsight(
      JSON.stringify({
        ...JSON.parse(GOOD),
        key_points: Array.from({ length: 30 }, (_, i) => `Point number ${i} with a specific: ${i}`),
        entities: Array.from({ length: 30 }, (_, i) => `Entity ${i}`),
        action_items: Array.from({ length: 30 }, (_, i) => `Do thing ${i}`),
      }),
    );
    expect(insight!.keyPoints).toHaveLength(5);
    expect(insight!.entities).toHaveLength(8);
    expect(insight!.actionItems).toHaveLength(3);
  });

  it('drops empty and duplicate list entries', () => {
    const insight = parseInsight(
      JSON.stringify({
        ...JSON.parse(GOOD),
        key_points: ['Boeing moves work', '', '   ', 'BOEING MOVES WORK', 'A second point'],
        entities: ['Boeing', 'boeing', null, 42],
      }),
    );
    expect(insight!.keyPoints).toEqual(['Boeing moves work', 'A second point']);
    expect(insight!.entities).toEqual(['Boeing']);
  });

  it('ignores lists that are not arrays', () => {
    const insight = parseInsight(
      JSON.stringify({ ...JSON.parse(GOOD), key_points: 'just a string', entities: { a: 1 } }),
    );
    expect(insight!.keyPoints).toEqual([]);
    expect(insight!.entities).toEqual([]);
  });

  it('truncates an over-long summary and key point', () => {
    const insight = parseInsight(
      JSON.stringify({
        ...JSON.parse(GOOD),
        summary: 'x'.repeat(2000),
        key_points: ['y'.repeat(500)],
      }),
    );
    expect(insight!.summary.length).toBeLessThanOrEqual(400);
    expect(insight!.summary.endsWith('…')).toBe(true);
    expect(insight!.keyPoints[0]!.length).toBeLessThanOrEqual(140);
  });

  it('derives a headline from the summary when the model omits one', () => {
    const insight = parseInsight(JSON.stringify({ ...JSON.parse(GOOD), headline: '' }));
    expect(insight!.headline.length).toBeGreaterThan(0);
    expect(insight!.headline.length).toBeLessThanOrEqual(90);
    expect(insight!.headline.startsWith('Boeing is shifting part of its 737 fuselage')).toBe(true);
  });

  it('keeps a short first sentence intact as the derived headline', () => {
    const insight = parseInsight(
      JSON.stringify({
        ...JSON.parse(GOOD),
        headline: '',
        summary: 'Boeing moved work. Then more.',
      }),
    );
    expect(insight!.headline).toBe('Boeing moved work.');
  });

  it('keeps HTML as inert text — insights are never rendered as markup', () => {
    const insight = parseInsight(
      JSON.stringify({
        ...JSON.parse(GOOD),
        summary: '<img src=x onerror=alert(1)> Boeing shifted production.',
        key_points: ['<script>alert(1)</script>'],
      }),
    );
    // Preserved verbatim rather than stripped: every consumer renders these as
    // React text nodes, so escaping is the renderer's job, not the parser's.
    expect(insight!.summary).toContain('<img src=x onerror=alert(1)>');
    expect(insight!.keyPoints[0]).toBe('<script>alert(1)</script>');
  });

  it('collapses whitespace so a card never renders ragged text', () => {
    const insight = parseInsight(
      JSON.stringify({ ...JSON.parse(GOOD), summary: 'Boeing\n\n  shifted\tproduction.' }),
    );
    expect(insight!.summary).toBe('Boeing shifted production.');
  });
});

describe('prompt builders', () => {
  it('anchors the importance scale so it cannot drift to all-sevens', () => {
    const system = buildInsightSystemPrompt();
    expect(system).toContain('Most editions are 3-5. Do not inflate.');
    expect(system).toContain('0-2  routine');
    expect(system).toContain('10   genuinely major news');
  });

  it('demands the news rather than a description of the newsletter', () => {
    const system = buildInsightSystemPrompt();
    expect(system).toContain('Report the NEWS, not the newsletter');
    expect(system).toContain('Never open with "This');
  });

  it('closes the category list to the shared taxonomy', () => {
    const system = buildInsightSystemPrompt();
    for (const category of INSIGHT_CATEGORIES) {
      expect(system).toContain(category);
    }
    expect(system).toContain('Do not invent a category');
  });

  it('sends the edition and nothing about the reader', () => {
    const message = buildInsightUserMessage({
      senderName: 'Aviation Week',
      senderDomain: 'aviationweek.com',
      subject: 'Supplier update',
      receivedAt: new Date('2026-08-01T10:00:00.000Z'),
      bodyText: 'Body text here.',
    });
    expect(message).toContain('Newsletter: Aviation Week (aviationweek.com)');
    expect(message).toContain('Subject: Supplier update');
    expect(message).toContain('Body text here.');
    // No user id, email, name or preferences reach the provider.
    expect(message.toLowerCase()).not.toContain('user');
  });

  it('truncates the body so one enormous edition cannot blow up a request', () => {
    const message = buildInsightUserMessage({
      senderName: 'X',
      senderDomain: 'x.com',
      subject: 'Y',
      receivedAt: new Date('2026-08-01T10:00:00.000Z'),
      bodyText: 'z'.repeat(MAX_BODY_CHARS * 3),
    });
    expect(message.length).toBeLessThan(MAX_BODY_CHARS + 500);
  });
});
