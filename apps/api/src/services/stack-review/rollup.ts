/**
 * Cross-stack rollup — pure merge of per-stack reviews into the panel atop the
 * Stacks space. No model call, which is the point: the rollup is a *view* of the
 * cards below it, so it can't contradict them the way an independent
 * generation could.
 *
 * Topics are matched on a normalized label, then ranked by how many distinct
 * stacks cover them: a subject showing up in three of your stacks is the most
 * interesting thing on the page, and it's something no single per-stack review
 * can see.
 */
import type { ReviewTopic, RollupTopic, StackReviewDto, StacksRollupDto } from './types.js';

/** Chips in the rollup panel. */
const MAX_ROLLUP_TOPICS = 6;

export interface RollupInput {
  stackId: string;
  stackTitle: string;
  review: StackReviewDto;
}

/** Match "AI agents", "ai agents" and "AI  Agents" as one topic. */
function normalizeLabel(label: string): string {
  return label.toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Pick the label to display when several stacks name a topic slightly
 * differently. Most-frequent spelling wins; ties break on the shorter string,
 * which is usually the cleaner one ("iPhone 18" over "the iPhone 18 launch").
 */
function preferredLabel(variants: string[]): string {
  const counts = new Map<string, number>();
  for (const v of variants) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts.entries()].sort(
    (a, b) => b[1] - a[1] || a[0].length - b[0].length || a[0].localeCompare(b[0]),
  )[0]![0];
}

/**
 * The strongest trend across two occurrences of the same topic. A topic that's
 * rising in *any* stack is rising overall — that's the signal worth surfacing.
 */
function mergeTrend(a: ReviewTopic['trend'], b: ReviewTopic['trend']): ReviewTopic['trend'] {
  const rank = { rising: 3, new: 2, steady: 1, falling: 0 } as const;
  return rank[a] >= rank[b] ? a : b;
}

interface Accumulator {
  labels: string[];
  trend: ReviewTopic['trend'];
  mentions: number;
  senderKeys: Set<string>;
  stackIds: Set<string>;
  stackTitles: string[];
}

/**
 * Merge per-stack reviews into the rollup.
 *
 * `narrative` is borrowed from the stack whose review carries the top topic,
 * rather than concatenating every stack's sentence into a paragraph — one real
 * sentence beats three stitched together.
 */
export function buildRollup(inputs: RollupInput[]): StacksRollupDto {
  const contributing = inputs.filter((i) => i.review.topics.length > 0);

  const windowStart = inputs[0]?.review.windowStart ?? new Date(0).toISOString();
  const editionCount = inputs.reduce((sum, i) => sum + i.review.editionCount, 0);

  // The honest "as of": the oldest contributing generation, not the newest.
  const timestamps = inputs.map((i) => i.review.generatedAt).sort();
  const generatedAt = timestamps[0] ?? null;

  const byTopic = new Map<string, Accumulator>();
  for (const { stackId, stackTitle, review } of contributing) {
    for (const topic of review.topics) {
      const key = normalizeLabel(topic.label);
      const acc = byTopic.get(key) ?? {
        labels: [],
        trend: topic.trend,
        mentions: 0,
        senderKeys: new Set<string>(),
        stackIds: new Set<string>(),
        stackTitles: [],
      };
      acc.labels.push(topic.label);
      acc.trend = mergeTrend(acc.trend, topic.trend);
      acc.mentions += topic.mentions;
      // Count distinct newsletters, not the sum of per-stack counts — the same
      // newsletter in two stacks is one newsletter talking about the topic.
      for (const i of topic.sourceIndices) {
        const senderId = review.citations[i]?.senderId;
        if (senderId) acc.senderKeys.add(senderId);
      }
      if (!acc.stackIds.has(stackId)) {
        acc.stackIds.add(stackId);
        acc.stackTitles.push(stackTitle);
      }
      byTopic.set(key, acc);
    }
  }

  const topics: RollupTopic[] = [...byTopic.values()]
    .map((acc) => ({
      label: preferredLabel(acc.labels),
      trend: acc.trend,
      // Indices are per-review, so they'd be meaningless merged across stacks.
      // The rollup chip is a summary, not a citation surface.
      sourceIndices: [],
      mentions: acc.mentions,
      newsletterCount: acc.senderKeys.size,
      stackCount: acc.stackIds.size,
      stackTitles: acc.stackTitles,
    }))
    .sort(
      (a, b) =>
        b.stackCount - a.stackCount ||
        b.newsletterCount - a.newsletterCount ||
        b.mentions - a.mentions ||
        a.label.localeCompare(b.label),
    )
    .slice(0, MAX_ROLLUP_TOPICS);

  const narrative = topics[0]
    ? (contributing.find((i) =>
        i.review.topics.some((t) => normalizeLabel(t.label) === normalizeLabel(topics[0]!.label)),
      )?.review.narrative ?? '')
    : '';

  return {
    windowStart,
    topics,
    narrative,
    stackCount: contributing.length,
    editionCount,
    generatedAt,
  };
}
