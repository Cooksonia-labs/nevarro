import type { ReactNode } from 'react';
import { HomeIcons } from '@nevarro/ui';
import type { SpaceId } from './spaces';

interface InsightLineProps {
  streakDays: number;
  spendLabel: string | null;
  prunable: number;
  /** Editions scoring 8+ today. Omitted when zero, like every other chip. */
  highImportance?: number;
  onOpenSpace: (id: SpaceId) => void;
}

/**
 * "Your day" — a quiet row of at-a-glance insights (reading streak, monthly
 * spend, subscriptions worth pruning). Each chip is a shortcut into the space
 * that owns it. Chips with nothing to say are omitted; the row hides entirely
 * when all three are empty.
 */
export function InsightLine({
  streakDays,
  spendLabel,
  prunable,
  highImportance = 0,
  onOpenSpace,
}: InsightLineProps) {
  const chips: ReactNode[] = [];

  // First: it's the only chip that's about *today's reading* rather than
  // standing account state, and it's the way into a space that's otherwise only
  // reachable from the rail.
  if (highImportance > 0) {
    chips.push(
      <Chip key="intelligence" tone="var(--danger)" onClick={() => onOpenSpace('intelligence')}>
        <HomeIcons.TrendingUp size={15} strokeWidth={1.8} />
        <span className="text-[color:var(--n-900)]">
          <b className="font-semibold">{highImportance}</b> high-importance today
        </span>
      </Chip>,
    );
  }
  if (streakDays > 0) {
    chips.push(
      <Chip key="streak" tone="var(--spend)" onClick={() => onOpenSpace('library')}>
        <HomeIcons.Flame size={15} strokeWidth={1.8} />
        <span className="text-[color:var(--n-900)]">
          <b className="font-semibold">{streakDays}-day</b> reading streak
        </span>
      </Chip>,
    );
  }
  if (spendLabel) {
    chips.push(
      <Chip key="spend" tone="var(--success)" onClick={() => onOpenSpace('money')}>
        <HomeIcons.CreditCard size={15} strokeWidth={1.8} />
        <span className="text-[color:var(--n-900)]">
          <b className="font-semibold">{spendLabel}</b>
          <span className="text-[color:var(--text-muted)]">/mo</span>
        </span>
      </Chip>,
    );
  }
  if (prunable > 0) {
    chips.push(
      <Chip key="prune" tone="var(--danger)" onClick={() => onOpenSpace('money')}>
        <HomeIcons.Scissors size={15} strokeWidth={1.8} />
        <span className="text-[color:var(--n-900)]">
          <b className="font-semibold">
            {prunable} newsletter{prunable === 1 ? '' : 's'}
          </b>{' '}
          worth pruning
        </span>
      </Chip>,
    );
  }

  if (chips.length === 0) return null;

  return (
    <section className="mb-11">
      <div className="mb-4 flex items-center gap-2">
        <h2 className="text-[13px] font-bold uppercase tracking-wide text-[color:var(--text-muted)]">
          Your day
        </h2>
      </div>
      <div className="flex flex-wrap gap-2.5">{chips}</div>
    </section>
  );
}

function Chip({
  tone,
  onClick,
  children,
}: {
  tone: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-2.5 rounded-2xl border border-[color:var(--n-200)] bg-[color:var(--n-100)] px-3.5 py-2.5 text-[13px] transition-colors hover:border-[color:var(--n-400)]"
    >
      <span className="inline-flex flex-none" style={{ color: tone }}>
        {children}
      </span>
    </button>
  );
}
