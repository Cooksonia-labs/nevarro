import { HomeIcons } from '@nevarro/ui';
import type { ReviewCitation, ReviewTopic, RollupTopic } from '@nevarro/api-client';
import { TopicChip } from './TopicChip';

/**
 * The "what's happening" panel — a stack review's visual form.
 *
 * ONE component with two mount points (the rollup atop the Stacks space, and a
 * per-stack card on `/stacks/:id`) so the two can't drift, the same way
 * `SettingsSections` backs both settings frames. The rollup passes `RollupTopic`s,
 * which carry an extra `stackCount`; everything else is identical.
 *
 * Renders nothing when there are no topics. The panel is additive — a stack with
 * a quiet week, or an install without an API key, should look exactly like it did
 * before the feature existed, not like a broken box.
 */

export interface ReviewPanelProps {
  eyebrow: string;
  topics: (ReviewTopic | RollupTopic)[];
  narrative: string;
  citations?: ReviewCitation[];
  /** ISO timestamp of generation, for the "as of" line. */
  generatedAt?: string | null;
  /** Rollup only — how many stacks fed the panel. */
  stackCount?: number;
}

function hasStackCount(topic: ReviewTopic | RollupTopic): topic is RollupTopic {
  return 'stackCount' in topic;
}

/** "as of Mon, Jul 27, 9:04 AM" — the honest freshness of a cached review. */
function asOfLabel(generatedAt: string): string | null {
  const date = new Date(generatedAt);
  if (Number.isNaN(date.getTime()) || date.getTime() === 0) return null;
  return date.toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/**
 * Keep only the editions a topic actually cites, in their original order.
 *
 * `citations` is the whole retrieved corpus — up to 24 editions — but most of
 * them didn't make a topic. Listing all of them would read as "here is your
 * week's mail" rather than "here is what this claim rests on".
 */
function citedOnly(
  citations: ReviewCitation[],
  topics: (ReviewTopic | RollupTopic)[],
): ReviewCitation[] {
  const cited = new Set(topics.flatMap((t) => t.sourceIndices));
  return citations.filter((_, i) => cited.has(i));
}

/**
 * The editions the topics rest on. Deliberately quiet — a review is a glance, not
 * a reading surface, so this is small text rather than cards.
 *
 * Unnumbered on purpose: the narrative carries no `[n]` markers, so numbering
 * would promise a linkage that isn't there. This is a provenance list.
 *
 * `catalog`-origin sources are labelled, because they're public discovery data
 * for a newsletter the reader doesn't subscribe to — not something they received.
 */
function Citations({ citations }: { citations: ReviewCitation[] }) {
  return (
    <ul className="mt-3.5 flex flex-col gap-1.5" data-testid="review-citations">
      {citations.map((citation, i) => (
        <li
          key={`${citation.issueId}-${i}`}
          className="flex items-baseline gap-1.5 text-xs text-[color:var(--text-muted)]"
        >
          {/* A plain bullet. An icon here (tried a quote glyph) reads as clutter
              at this size and competes with the sender name for attention. */}
          <span aria-hidden className="shrink-0 opacity-60">
            ·
          </span>
          <span className="min-w-0">
            <span className="font-semibold text-[color:var(--n-700)]">{citation.senderName}</span>
            {' — '}
            <span>{citation.subject}</span>
            {citation.origin === 'catalog' ? (
              <span className="ml-1 rounded bg-[color:var(--n-200)] px-1 py-0.5 text-[10px] font-semibold uppercase tracking-wide">
                from the catalog
              </span>
            ) : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function ReviewPanel({
  eyebrow,
  topics,
  narrative,
  citations,
  generatedAt,
  stackCount,
}: ReviewPanelProps) {
  // A panel with no topics has nothing to say. Say nothing.
  if (topics.length === 0) return null;

  const asOf = generatedAt ? asOfLabel(generatedAt) : null;
  const sources = citations ? citedOnly(citations, topics) : [];

  return (
    <section
      data-testid="review-panel"
      aria-labelledby="review-panel-heading"
      className="mb-9 rounded-2xl border border-[color:var(--n-300)] bg-[color:var(--n-100)] p-5"
    >
      <div className="mb-3.5 flex flex-wrap items-center gap-2.5">
        <span
          className="grid h-8 w-8 place-items-center rounded-xl"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--accent) 14%, transparent)',
            color: 'var(--accent)',
          }}
          aria-hidden
        >
          <HomeIcons.TrendingUp size={17} strokeWidth={1.8} />
        </span>
        <h2
          id="review-panel-heading"
          className="text-xs font-bold uppercase tracking-wider text-[color:var(--text-muted)]"
        >
          {eyebrow}
        </h2>
        {stackCount !== undefined && stackCount > 0 ? (
          <span className="rounded-full bg-[color:var(--n-200)] px-2 py-0.5 text-xs font-semibold text-[color:var(--text-muted)]">
            {stackCount} {stackCount === 1 ? 'stack' : 'stacks'}
          </span>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-2">
        {topics.map((topic) => (
          <TopicChip
            key={topic.label}
            label={topic.label}
            trend={topic.trend}
            mentions={topic.mentions}
            newsletterCount={topic.newsletterCount}
            {...(hasStackCount(topic)
              ? { stackCount: topic.stackCount, stackTitles: topic.stackTitles }
              : {})}
          />
        ))}
      </div>

      {narrative ? (
        <p
          data-testid="review-narrative"
          className="mt-4 max-w-[62ch] text-sm leading-relaxed text-[color:var(--n-700)]"
        >
          {narrative}
        </p>
      ) : null}

      {sources.length > 0 ? <Citations citations={sources} /> : null}

      {asOf ? (
        <p className="mt-3 text-xs text-[color:var(--text-muted)]">Reviewed as of {asOf}</p>
      ) : null}
    </section>
  );
}
