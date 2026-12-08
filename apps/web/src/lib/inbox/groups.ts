import type { IssueListItem } from '@nevarro/api-client';

export type IssueGroup = 'today' | 'yesterday' | 'this-week' | 'earlier';

export const GROUP_LABEL: Record<IssueGroup, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  'this-week': 'This week',
  earlier: 'Earlier',
};

const GROUP_ORDER: ReadonlyArray<IssueGroup> = ['today', 'yesterday', 'this-week', 'earlier'];

function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

export function groupOf(iso: string, now: Date = new Date()): IssueGroup {
  const d = new Date(iso);
  const today = startOfDay(now);
  const dayMs = 1000 * 60 * 60 * 24;
  const dStart = startOfDay(d);
  const diffDays = Math.round((today.getTime() - dStart.getTime()) / dayMs);
  if (diffDays <= 0) return 'today';
  if (diffDays === 1) return 'yesterday';
  if (diffDays < 7) return 'this-week';
  return 'earlier';
}

export type InboxRow =
  | { kind: 'header'; group: IssueGroup; id: string }
  | { kind: 'issue'; issue: IssueListItem };

export function buildRows(issues: IssueListItem[], now: Date = new Date()): InboxRow[] {
  const rows: InboxRow[] = [];
  let currentGroup: IssueGroup | null = null;
  for (const issue of issues) {
    const g = groupOf(issue.receivedAt, now);
    if (g !== currentGroup) {
      rows.push({ kind: 'header', group: g, id: `header:${g}` });
      currentGroup = g;
    }
    rows.push({ kind: 'issue', issue });
  }
  return rows;
}

export { GROUP_ORDER };
