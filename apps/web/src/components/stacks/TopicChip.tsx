import { HomeIcons } from '@nevarro/ui';
import type { TopicTrend } from '@nevarro/api-client';

/**
 * One trending-topic chip in a stack review.
 *
 * Trend is carried by **glyph + text**, never by colour alone: the arrow has a
 * word beside it in the accessible name ("rising", "new"), so the chip still
 * reads correctly to a screen reader and in monochrome. Colour is a reinforcement
 * of the arrow, not the signal.
 *
 * Counts come from the server, which derives them from the citations behind the
 * topic — a chip can't claim more mentions than it has editions to back.
 */

interface TrendStyle {
  Icon: (typeof HomeIcons)['TrendingUp'];
  /** Word used in the accessible name — the non-colour carrier of the trend. */
  word: string;
  color: string;
}

const TRENDS: Record<TopicTrend, TrendStyle> = {
  rising: { Icon: HomeIcons.TrendingUp, word: 'rising', color: 'var(--success)' },
  new: { Icon: HomeIcons.Sparkles, word: 'new this week', color: 'var(--accent)' },
  steady: { Icon: HomeIcons.Minus, word: 'steady', color: 'var(--text-muted)' },
  falling: { Icon: HomeIcons.TrendingDown, word: 'cooling off', color: 'var(--text-muted)' },
};

export interface TopicChipProps {
  label: string;
  trend: TopicTrend;
  mentions: number;
  newsletterCount: number;
  /** Rollup chips only: how many of the reader's stacks cover this topic. */
  stackCount?: number;
  stackTitles?: string[];
}

/** The full detail, for the accessible name: "6 mentions · 4 newsletters · 3 stacks". */
function countLabel(mentions: number, newsletterCount: number, stackCount?: number): string {
  const parts = [
    `${mentions} ${mentions === 1 ? 'mention' : 'mentions'}`,
    `${newsletterCount} ${newsletterCount === 1 ? 'newsletter' : 'newsletters'}`,
  ];
  if (stackCount !== undefined) {
    parts.push(`${stackCount} ${stackCount === 1 ? 'stack' : 'stacks'}`);
  }
  return parts.join(' · ');
}

/**
 * The single fact shown under the label.
 *
 * An earlier pass rendered "6 · 4 nl · 3 st", which is unreadable on screen —
 * nobody decodes "3 st" as "three stacks". One spelled-out number reads instantly,
 * and the full breakdown is still in the accessible name. Spread beats volume as
 * the headline: a topic in four newsletters is a trend, six mentions in one isn't.
 */
function spreadLabel(newsletterCount: number, stackCount?: number): string {
  if (stackCount !== undefined) {
    return `in ${stackCount} ${stackCount === 1 ? 'stack' : 'stacks'}`;
  }
  return `in ${newsletterCount} ${newsletterCount === 1 ? 'newsletter' : 'newsletters'}`;
}

export function TopicChip({
  label,
  trend,
  mentions,
  newsletterCount,
  stackCount,
  stackTitles,
}: TopicChipProps) {
  const { Icon, word, color } = TRENDS[trend];
  const counts = countLabel(mentions, newsletterCount, stackCount);

  return (
    <div
      data-testid="topic-chip"
      data-trend={trend}
      className="flex min-w-0 flex-col gap-1 rounded-2xl border border-[color:var(--n-300)] bg-[color:var(--n-100)] px-3.5 py-2.5"
      // Everything the chip conveys, in one string — the visible text shows only
      // the spread, so the full breakdown lives here.
      aria-label={`${label} — ${word}, ${counts}${
        stackTitles?.length ? ` (${stackTitles.join(', ')})` : ''
      }`}
    >
      <div className="flex items-center gap-1.5">
        <Icon size={14} strokeWidth={2} style={{ color }} aria-hidden />
        <span className="truncate text-[13px] font-semibold text-[color:var(--n-900)]">
          {label}
        </span>
      </div>
      <span aria-hidden className="text-xs text-[color:var(--text-muted)]">
        {spreadLabel(newsletterCount, stackCount)}
      </span>
    </div>
  );
}
