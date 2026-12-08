/**
 * The extraction prompt — what Ask is allowed to remember about a reader.
 *
 * Pure builders, unit-tested, and kept with the feature like every other Ask
 * prompt. Names no vendor: this goes through `AIRequest` like everything else.
 *
 * The prompt asks for restraint in several places because the failure mode here
 * is not "extracts too little", it is "manufactures a profile out of small
 * talk". A reader who chatted about the Fed for ten turns has told us nothing
 * durable about themselves, and a memory that says otherwise is worse than no
 * memory at all — it will steer every future answer.
 */
import type { AskTurn } from '../service.js';

/** How many recent turns the extractor sees. */
export const MEMORY_CONTEXT_TURNS = 6;
/** Hard cap on the transcript handed over, applied from the end. */
export const MEMORY_CONTEXT_CHARS = 4_000;
/** Output budget. The reply is a small JSON object or nothing. */
export const MEMORY_MAX_TOKENS = 400;
/** Never accept more than this from one conversation. */
export const MEMORY_MAX_PER_CONVERSATION = 3;
/** Value length cap, enforced by the parser, not merely requested here. */
export const MEMORY_VALUE_CHARS = 180;
/** Key length cap, likewise. */
export const MEMORY_KEY_CHARS = 40;

export function buildMemorySystemPrompt(): string {
  return [
    'You extract durable facts about a reader from their conversation with a newsletter assistant.',
    '',
    'Reply with ONE JSON object and nothing else — no preamble, no code fence, no commentary.',
    '',
    '{',
    '  "memories": [',
    '    { "kind": "context" | "interest" | "preference",',
    `      "key": string,      // lowercase slug, a-z 0-9 and hyphens, <=${MEMORY_KEY_CHARS} chars`,
    `      "value": string }   // <=${MEMORY_VALUE_CHARS} chars, one plain sentence about the reader`,
    '  ]',
    '}',
    '',
    'Rules:',
    '',
    '1. Extract only what the READER said about themselves. Never extract anything the assistant said, and never extract anything from a newsletter’s content.',
    '',
    '2. Durable only. "I work in fixed income" is durable. "I am looking at the Fed piece today" is not. If it will be false next month, leave it out.',
    '',
    '3. Three kinds and nothing else:',
    '     context    — their work, field, role, or situation.',
    '     interest   — a topic they return to, stated as their own interest.',
    '     preference — how they want answers shaped (length, tone, what to skip).',
    '',
    '4. key is the fact’s identity, so a restatement overwrites rather than duplicates. Use the stable noun: "job", "employer", "answer-length", "topic-credit-markets". Never put the value in the key.',
    '',
    '5. value is one plain sentence in the third person: "Trades investment-grade credit." Not "You trade..." and not "I trade...".',
    '',
    '6. Never record a name, an email address, a phone number, a street address, a password, an account number, a health condition, or anything about the reader’s personal finances beyond the topics they read about.',
    '',
    `7. Most conversations contain nothing durable. An empty array is the correct and common answer. Do not manufacture a memory to fill the object.`,
    '',
    `8. At most ${MEMORY_MAX_PER_CONVERSATION} memories per conversation.`,
  ].join('\n');
}

/**
 * The transcript to mine, newest turns last.
 *
 * Assistant turns are included because they give a bare "yes" or "the second
 * one" something to refer to. Rule 1 is what keeps the assistant's own words
 * from being extracted as facts about the reader.
 *
 * Truncation is from the *end*: the most recent turns are the ones most likely
 * to carry what the reader just said about themselves.
 */
export function buildMemoryTranscript(
  history: AskTurn[],
  current: string,
  maxChars = MEMORY_CONTEXT_CHARS,
): string {
  const turns: AskTurn[] = [...history, { role: 'user', content: current }];
  const rendered = turns
    .slice(-MEMORY_CONTEXT_TURNS)
    .map((t) => `${t.role === 'user' ? 'Reader' : 'Assistant'}: ${t.content.trim()}`)
    .join('\n\n');
  return rendered.length <= maxChars ? rendered : rendered.slice(rendered.length - maxChars);
}
