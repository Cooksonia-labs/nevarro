import type { InsightInput } from './types.js';

/**
 * Prompt construction for edition insights. Pure — the impure call lives in
 * `service.ts`, and these builders are asserted directly in tests.
 *
 * The whole feature turns on one distinction: **report the news, not the
 * newsletter.** "Boeing is moving 737 fuselage work to a second supplier" is
 * useful; "This issue discusses Boeing's supply chain" is a table of contents
 * the reader could have written themselves from the subject line.
 */

export const MAX_SUMMARY_CHARS = 400;
export const MAX_HEADLINE_CHARS = 90;
export const MAX_KEY_POINTS = 5;
export const MAX_KEY_POINT_CHARS = 140;
export const MAX_ENTITIES = 8;
export const MAX_ENTITY_CHARS = 60;
export const MAX_ACTION_ITEMS = 3;
export const MAX_ACTION_ITEM_CHARS = 140;
/** ~3k tokens of input. Newsletters bury the lede rarely; the top is enough. */
export const MAX_BODY_CHARS = 12_000;

/**
 * The closed category list. Constraining the model to a fixed vocabulary (rather
 * than letting it invent labels) is what lets an insight's category join with
 * `recommendations/hybrid-ranker.ts` `contentScoreFor` and `User.interests` for
 * free — a model that answers "aerospace-supply-chain" matches nothing.
 *
 * **Mirrors `INTEREST_TOPICS` in `packages/api-client/src/interests.ts` — keep
 * the two in step.** Not imported from there on purpose: `apps/api` deliberately
 * doesn't depend on its own client package (see the note in `schemas/auth.ts`,
 * where interests are shape-validated only because the client owns the
 * vocabulary), and a server importing its client would invert that.
 */
export const INSIGHT_CATEGORIES: readonly string[] = [
  'tech',
  'ai',
  'business',
  'finance',
  'startups',
  'news',
  'politics',
  'culture',
  'design',
  'science',
  'health',
  'sports',
  'crypto',
  'food',
  'gaming',
  'other',
];

export function buildInsightSystemPrompt(): string {
  return [
    'You are a newsletter analyst. You read one edition and report what a busy reader needs to know.',
    '',
    'Reply with ONE JSON object and nothing else — no preamble, no code fence, no commentary.',
    '',
    '{',
    '  "headline": string,          // <=90 chars, the single most important thing that happened',
    '  "summary": string,           // 2-3 sentences, <=400 chars',
    '  "importance_score": number,  // integer 0-10',
    '  "category": string,          // exactly one of the categories listed below',
    '  "key_points": string[],      // 0-5 bullets, <=140 chars each',
    '  "entities": string[],        // 0-8 proper nouns actually named in the text',
    '  "action_items": string[]     // 0-3, only when the reader is asked to do something',
    '}',
    '',
    'Rules:',
    '',
    '1. Report the NEWS, not the newsletter. Write "Anthropic shipped X", never "This',
    '   issue discusses X" or "The author argues that". Never open with "This',
    '   newsletter", "This edition", or "The author".',
    '',
    '2. Every key point must carry a specific — a number, a name, a date, a place. A',
    '   bullet with no specific is not a key point; leave it out. Two sharp bullets',
    '   beat five vague ones.',
    '',
    '3. importance_score, anchored so the scale cannot drift:',
    '     0-2  routine, filler, housekeeping, mostly ads',
    '     3-5  useful background; interesting but nothing changes',
    '     6-7  notable; changes how someone in this field thinks',
    '     8-9  significant; someone in this field acts on it this week',
    '     10   genuinely major news',
    '   Most editions are 3-5. Do not inflate. A 9 should be rare.',
    '',
    `4. category must be exactly one of: ${INSIGHT_CATEGORIES.join(', ')}.`,
    '   Use "other" if none fit. Do not invent a category.',
    '',
    '5. entities are proper nouns that actually appear in the text — companies,',
    '   people, products, places. Copy them verbatim. No generic nouns, no topics.',
    '',
    '6. action_items only when the edition asks the reader to DO something with a',
    '   deadline or a link — an event to register for, a comment period closing.',
    '   Most editions have none. An empty array is the correct and common answer.',
    '',
    '7. Ground everything in the text provided. Never add facts from memory. If the',
    '   edition is mostly ads and housekeeping, say so briefly and score it 2 or less',
    '   rather than inventing substance.',
  ].join('\n');
}

/**
 * The user message. Deliberately bare: the model sees the edition and nothing
 * about who is reading it. No user data reaches the provider.
 */
export function buildInsightUserMessage(input: InsightInput): string {
  const body = input.bodyText.slice(0, MAX_BODY_CHARS);
  return [
    `Newsletter: ${input.senderName} (${input.senderDomain})`,
    `Subject: ${input.subject}`,
    `Received: ${input.receivedAt.toISOString()}`,
    '',
    '---',
    body,
  ].join('\n');
}
