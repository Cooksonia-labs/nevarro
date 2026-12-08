/**
 * Review parsing — turns raw model output into a `ReviewTopic[]` we're willing
 * to render. Pure, and the security boundary for this feature.
 *
 * The model is asked for JSON, but its output is untrusted input like any other:
 * it can arrive fenced, truncated, with citations pointing at editions that
 * don't exist, with thirty topics, or with counts that flatter the answer. Every
 * one of those is handled here rather than downstream.
 *
 * The load-bearing rule: **counts are recomputed, never read.** `mentions` and
 * `newsletterCount` are derived from the surviving `sourceIndices`, so a chip can
 * never claim "6 mentions across 3 newsletters" unless six real editions from
 * three real senders are cited behind it.
 */
import { z } from 'zod';
import { extractJsonObject } from '../ai/extract-json.js';
import { MAX_NARRATIVE_CHARS, MAX_TOPICS } from './prompt.js';
import { TOPIC_TRENDS, type CorpusEdition, type ReviewTopic, type TopicTrend } from './types.js';

const MAX_LABEL_CHARS = 48;

const RawTopic = z.object({
  label: z.string(),
  trend: z.string(),
  sourceIndices: z.array(z.number()).default([]),
});

const RawReview = z.object({
  topics: z.array(RawTopic).default([]),
  narrative: z.string().default(''),
});

export interface ParsedReview {
  topics: ReviewTopic[];
  narrative: string;
}

/**
 * Pull the JSON object out of a model response. Shared with the insight
 * pipeline — re-exported here so this module's existing callers and tests keep
 * importing it from where they always have.
 */
export { extractJsonObject };

function normalizeTrend(value: string): TopicTrend {
  const lower = value.trim().toLowerCase();
  return (TOPIC_TRENDS as readonly string[]).includes(lower) ? (lower as TopicTrend) : 'new';
}

function clampText(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

/**
 * Validate + normalize one generation against the editions it was grounded on.
 *
 * `editions` is the authority on what may be cited: a `sourceIndices` entry is
 * kept only if it's a 1-based index into that array. Topics left with no valid
 * citation are dropped entirely — an uncited trend claim is exactly what this
 * feature must not ship.
 */
export function parseReview(raw: string, editions: CorpusEdition[]): ParsedReview | null {
  const json = extractJsonObject(raw);
  if (json === null) return null;

  const result = RawReview.safeParse(json);
  if (!result.success) return null;

  const seenLabels = new Set<string>();
  const topics: ReviewTopic[] = [];

  for (const rawTopic of result.data.topics) {
    const label = clampText(rawTopic.label, MAX_LABEL_CHARS);
    if (!label) continue;

    // Two chips reading "AI agents" is a rendering bug, not two trends.
    const key = label.toLowerCase();
    if (seenLabels.has(key)) continue;

    // 1-based on the wire (the prompt numbers editions from [1]) → 0-based here.
    // Dedupe, since a repeated index would inflate `mentions`.
    const indices = [...new Set(rawTopic.sourceIndices)]
      .map((n) => Math.trunc(n) - 1)
      .filter((i) => i >= 0 && i < editions.length);
    if (indices.length === 0) continue;

    const senderIds = new Set(indices.map((i) => editions[i]!.citation.senderId));

    seenLabels.add(key);
    topics.push({
      label,
      trend: normalizeTrend(rawTopic.trend),
      sourceIndices: indices,
      mentions: indices.length,
      newsletterCount: senderIds.size,
    });

    if (topics.length >= MAX_TOPICS) break;
  }

  return {
    topics,
    narrative: clampText(result.data.narrative, MAX_NARRATIVE_CHARS),
  };
}
