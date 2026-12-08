/**
 * Review prompting — pure prompt construction for the Stack Review call.
 *
 * Same grounding contract as Ask (`services/ask/service.ts`): the model only
 * ever sees the numbered editions we retrieved, is told to work solely from
 * them, and cites by index. The difference is the output shape — Ask streams
 * prose, a review returns one small JSON object we can render as chips.
 *
 * The previous window's topic labels go in so the model can judge movement
 * (`rising` vs `steady`) rather than us inferring it from a string diff, which
 * would call "AI agents" and "AI agent tooling" two unrelated topics.
 */
import type { CorpusEdition, TopicTrend } from './types.js';

/** Topic chips a review may return. Beyond ~5 the panel stops being scannable. */
export const MAX_TOPICS = 5;

/** Hard cap on the narrative, enforced again in `parse.ts`. */
export const MAX_NARRATIVE_CHARS = 220;

export interface ReviewPromptInput {
  stackTitle: string;
  editions: CorpusEdition[];
  /** Topic labels from the previous window; empty on a stack's first review. */
  previousTopics: string[];
}

const TREND_RULES: Record<TopicTrend, string> = {
  new: 'the topic does not appear in the previous topics list',
  rising: 'it was in the previous list and the sources show more or more urgent coverage now',
  steady: 'it was in the previous list and coverage looks similar',
  falling: 'it was in the previous list and coverage is winding down',
};

export function buildReviewSystemPrompt(): string {
  return [
    'You are Stack Review, a feature of a newsletter reading app. Given recent editions from',
    'the newsletters in one of a reader\'s collections ("a stack"), you identify what those',
    'newsletters are actually talking about right now.',
    '',
    'Rules:',
    '- Work ONLY from the numbered Editions in the user message. Never use outside knowledge.',
    `- Return at most ${MAX_TOPICS} topics, most prominent first. Fewer is better than padding.`,
    '- A topic is a concrete subject being discussed ("on-device AI", "the iPhone 18 launch",',
    '  "Fed rate cuts") — not a vague theme ("technology", "news", "interesting developments").',
    '- Prefer a topic that more than one newsletter covers. A single mention is rarely a trend.',
    '- `sourceIndices` must list the edition numbers discussing that topic. Only cite editions',
    '  that genuinely discuss it; an unsupported citation is worse than a missing topic.',
    '- Assign `trend` by comparing against the "Previously" list:',
    ...(Object.entries(TREND_RULES) as [TopicTrend, string][]).map(
      ([trend, rule]) => `    "${trend}" — ${rule}`,
    ),
    `- \`narrative\` is ONE sentence (max ${MAX_NARRATIVE_CHARS} characters) tying the top topics`,
    '  together, naming the newsletters where it helps. No preamble, no "In summary".',
    '- If the editions show no discernible common subject, return an empty `topics` array and a',
    '  narrative saying the stack was quiet this week. Never invent a trend to fill the space.',
    '',
    'Respond with ONLY a JSON object, no prose and no code fence:',
    '{"topics":[{"label":string,"trend":"new"|"rising"|"steady"|"falling","sourceIndices":[number]}],"narrative":string}',
  ].join('\n');
}

/** Render the retrieved editions as the numbered block the model cites by index. */
export function buildEditionsBlock(editions: CorpusEdition[]): string {
  if (editions.length === 0) return 'Editions: (none)';
  const items = editions.map((edition, i) => {
    const { senderName, subject, receivedAt } = edition.citation;
    const dated = receivedAt ? ` (${receivedAt.slice(0, 10)})` : '';
    return `[${i + 1}] ${senderName} — ${subject}${dated}\n${edition.content.trim()}`;
  });
  return ['Editions:', ...items].join('\n\n');
}

/** The user-turn content: stack name, last week's topics, then the editions. */
export function buildReviewUserMessage(input: ReviewPromptInput): string {
  const previously =
    input.previousTopics.length > 0
      ? `Previously (last week's topics): ${input.previousTopics.join(', ')}`
      : 'Previously: no earlier review for this stack — every topic is "new".';
  return [`Stack: ${input.stackTitle}`, previously, '', buildEditionsBlock(input.editions)].join(
    '\n',
  );
}
