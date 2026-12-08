import type { MouseEvent } from 'react';
import { Archive, Clock } from '@nevarro/ui';
import { SaveBurst } from '../delight/SaveBurst';

export interface QuickActionsProps {
  onSave: () => void;
  onSnooze: () => void;
  onArchive: () => void;
  className?: string;
}

export function QuickActions({ onSave, onSnooze, onArchive, className }: QuickActionsProps) {
  return (
    <div
      data-testid="quick-actions"
      className={[
        'pointer-events-auto hidden items-center gap-0.5 opacity-0 transition-opacity duration-150 group-hover:flex group-hover:opacity-100',
        className ?? '',
      ].join(' ')}
    >
      <SaveBurst onSave={onSave} />
      <ActionButton label="Snooze" onClick={onSnooze} icon={<Clock size={14} />} />
      <ActionButton label="Archive" onClick={onArchive} icon={<Archive size={14} />} />
    </div>
  );
}

function ActionButton({
  icon,
  label,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  function handle(e: MouseEvent) {
    e.stopPropagation();
    onClick();
  }
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={handle}
      className="inline-flex h-7 w-7 items-center justify-center rounded text-[color:var(--text-muted)] transition-colors hover:bg-[color:var(--n-200)] hover:text-[color:var(--n-900)]"
    >
      {icon}
    </button>
  );
}
