import { z } from 'zod';
import { extractJsonObject } from '../ai/extract-json.js';
import {
  INSIGHT_CATEGORIES,
  MAX_ACTION_ITEMS,
  MAX_ACTION_ITEM_CHARS,
  MAX_ENTITIES,
  MAX_ENTITY_CHARS,
  MAX_HEADLINE_CHARS,
  MAX_KEY_POINTS,
  MAX_KEY_POINT_CHARS,
  MAX_SUMMARY_CHARS,
} from './prompt.js';
import type { InsightJson } from './types.js';

/**
 * Insight parsing — the security boundary for this feature.
 *
 * Model output is untrusted input like any other. It arrives fenced, wrapped in
 * prose, with thirty bullets, with `importance_score: 99` or `"high"`, with an
 * invented category, or with HTML smuggled into a string. All of that is
 * neutralised here rather than downstream.
 *
 * Two shaping decisions:
 *
 * - **Clamp, don't reject.** One bad field shouldn't burn a generation we paid
 *   for, so a score of 99 becomes 10 and a 40-bullet list becomes the first five.
 * - **Except an empty summary.** An insight with nothing to say isn't an empty
 *   insight, it's a failed generation — returning null lets the worker mark it
 *   FAILED and retry rather than persisting a blank card forever.
 *
 * Everything here renders as a React text node. No field is ever passed to
 * `dangerouslySetInnerHTML`.
 */

const RawInsight = z.object({
  headline: z.unknown().optional(),
  summary: z.unknown().optional(),
  importance_score: z.unknown().optional(),
  category: z.unknown().optional(),
  key_points: z.unknown().optional(),
  entities: z.unknown().optional(),
  action_items: z.unknown().optional(),
});

function asText(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function clampText(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/** Clean, clamp, drop empties, dedupe case-insensitively, cap the count. */
function cleanList(value: unknown, maxItems: number, maxChars: number): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of value) {
    const text = clampText(asText(entry), maxChars);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= maxItems) break;
  }
  return out;
}

/**
 * The middle of the "useful background" band — where an unscored insight lands.
 * Deliberately neither a flattering high (which would promote noise) nor 0
 * (which would bury something we simply failed to score).
 */
const DEFAULT_SCORE = 4;

/**
 * A score arrives as a number, a numeric string, or occasionally a word. Only
 * something that reads as a number is trusted.
 */
function normalizeScore(value: unknown): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.min(10, Math.max(0, Math.round(value))) : DEFAULT_SCORE;
  }
  const text = asText(value);
  // `Number('')` is 0, so an absent or blank score would silently become the
  // *lowest* importance and be buried — worse than the honest mid-scale default.
  if (!text) return DEFAULT_SCORE;
  const parsed = Number(text);
  if (!Number.isFinite(parsed)) return DEFAULT_SCORE;
  return Math.min(10, Math.max(0, Math.round(parsed)));
}

function normalizeCategory(value: unknown): string {
  const slug = asText(value).toLowerCase();
  return INSIGHT_CATEGORIES.includes(slug) ? slug : 'other';
}

/** First sentence of the summary, for when the model omitted a headline. */
function headlineFrom(summary: string): string {
  const firstSentence = /^(.+?[.!?])(\s|$)/.exec(summary)?.[1] ?? summary;
  return clampText(firstSentence, MAX_HEADLINE_CHARS);
}

export function parseInsight(raw: string): InsightJson | null {
  const json = extractJsonObject(raw);
  if (json === null) return null;

  const result = RawInsight.safeParse(json);
  if (!result.success) return null;

  const summary = clampText(asText(result.data.summary), MAX_SUMMARY_CHARS);
  // No summary means nothing usable was generated — a failure, not an empty.
  if (!summary) return null;

  const headline = clampText(asText(result.data.headline), MAX_HEADLINE_CHARS);

  return {
    headline: headline || headlineFrom(summary),
    summary,
    importanceScore: normalizeScore(result.data.importance_score),
    category: normalizeCategory(result.data.category),
    keyPoints: cleanList(result.data.key_points, MAX_KEY_POINTS, MAX_KEY_POINT_CHARS),
    entities: cleanList(result.data.entities, MAX_ENTITIES, MAX_ENTITY_CHARS),
    actionItems: cleanList(result.data.action_items, MAX_ACTION_ITEMS, MAX_ACTION_ITEM_CHARS),
  };
}
