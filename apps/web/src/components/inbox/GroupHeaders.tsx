import { GROUP_LABEL, type IssueGroup } from '../../lib/inbox/groups';

export const GROUP_HEADER_HEIGHT_PX = 28;

export function GroupHeader({ group }: { group: IssueGroup }) {
  return (
    <div
      role="presentation"
      data-testid={`group-header-${group}`}
      className="flex h-[28px] items-end border-b border-[color:var(--n-200)] px-4 pb-1 text-[11px] font-medium uppercase tracking-[0.12em] text-muted"
      style={{ background: 'var(--n-50)' }}
    >
      {GROUP_LABEL[group]}
    </div>
  );
}

export interface StickyGroupHeaderProps {
  group: IssueGroup | null;
}

export function StickyGroupHeader({ group }: StickyGroupHeaderProps) {
  if (!group) return null;
  return (
    <div
      aria-hidden
      data-testid="sticky-group-header"
      className="pointer-events-none sticky top-0 z-10 -mb-[28px] flex h-[28px] items-end border-b border-[color:var(--n-200)] px-4 pb-1 text-[11px] font-medium uppercase tracking-[0.12em] text-muted backdrop-blur"
      style={{ background: 'color-mix(in srgb, var(--n-50) 88%, transparent)' }}
    >
      {GROUP_LABEL[group]}
    </div>
  );
}
