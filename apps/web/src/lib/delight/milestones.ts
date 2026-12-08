import type { SavingsSummary, StatsResponse } from '@nevarro/api-client';

/**
 * Milestone moments (Task 4.13, step 5).
 *
 * Each milestone fires once, the first time its threshold is crossed, and
 * is then remembered in localStorage so it never nags again. Detection runs
 * off data the app already loads — reading stats plus the cost surface's
 * realised-savings figure — so no milestone-only fetch is required.
 */
export interface Milestone {
  id: string;
  title: string;
  subtitle: string;
}

/** Everything a milestone can be evaluated against. `savings` is optional so
 *  detection still works before the cost query resolves. */
export interface MilestoneInput {
  stats: StatsResponse;
  savings?: SavingsSummary | null;
}

interface MilestoneDef extends Milestone {
  achieved: (input: MilestoneInput) => boolean;
}

/** $20 of realised savings — the "First $20 saved by canceling" moment. */
const SAVINGS_MILESTONE_CENTS = 2000;

const DEFS: MilestoneDef[] = [
  {
    id: 'reads-100',
    title: '100 newsletters read',
    subtitle: 'A hundred good reads. The inbox is a tool now, not a pile.',
    achieved: ({ stats }) => (stats?.reading?.issuesReadThisMonth ?? 0) >= 100,
  },
  {
    id: 'streak-7',
    title: '1-week reading streak',
    subtitle: 'Seven days in a row — that’s officially a habit.',
    achieved: ({ stats }) => (stats?.reading?.currentStreakDays ?? 0) >= 7,
  },
  {
    id: 'savings-20',
    title: 'First $20 saved',
    subtitle: 'Twenty dollars a month you’re no longer paying to not read. That’s the point.',
    achieved: ({ savings }) => (savings?.totalSavedCents ?? 0) >= SAVINGS_MILESTONE_CENTS,
  },
];

const SEEN_KEY = 'nevarro:delight:milestones-seen';

export function loadSeenMilestones(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(SEEN_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function markMilestoneSeen(id: string): void {
  if (typeof window === 'undefined') return;
  const seen = loadSeenMilestones();
  if (seen.includes(id)) return;
  window.localStorage.setItem(SEEN_KEY, JSON.stringify([...seen, id]));
}

/** The first achieved-but-unseen milestone for this input, if any. */
export function nextUnseenMilestone(
  input: MilestoneInput,
  seen: string[] = loadSeenMilestones(),
): Milestone | null {
  const def = DEFS.find((d) => d.achieved(input) && !seen.includes(d.id));
  if (!def) return null;
  const { achieved: _achieved, ...milestone } = def;
  return milestone;
}

/** Exposed for tests. */
export const MILESTONE_DEFS: ReadonlyArray<Milestone> = DEFS;
