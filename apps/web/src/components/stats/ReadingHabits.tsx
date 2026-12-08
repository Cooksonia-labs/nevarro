import { BookOpen, Check, Clock, Numeric } from '@nevarro/ui';
import type { StatsReadingHabits as Habits } from '@nevarro/api-client';
import { ChartFrame } from './ChartFrame';
import { EmptyWidget } from './EmptyWidget';

interface Props {
  reading: Habits;
}

function formatDuration(seconds: number | null): string {
  if (seconds === null) return '—';
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins < 60) return secs === 0 ? `${mins}m` : `${mins}m ${secs}s`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins === 0 ? `${hours}h` : `${hours}h ${remMins}m`;
}

export function ReadingHabitsCard({ reading }: Props) {
  const noReads = reading.issuesReadThisMonth === 0;

  return (
    <ChartFrame
      title="Reading habits"
      hero={{ value: reading.issuesReadThisMonth.toLocaleString(), label: 'issues this month' }}
      caption="this month"
      bodyHeight={120}
    >
      {noReads ? (
        <EmptyWidget message="Open a few issues to start tracking your habits." />
      ) : (
        <div className="grid h-full grid-cols-3 gap-3">
          <Stat
            icon={<BookOpen size={14} className="text-[color:var(--text-muted)]" />}
            label="Issues read"
            value={reading.issuesReadThisMonth.toLocaleString()}
          />
          <Stat
            icon={<Clock size={14} className="text-[color:var(--text-muted)]" />}
            label="Avg read time"
            value={formatDuration(reading.averageReadTimeSeconds)}
          />
          <Stat
            icon={<Check size={14} className="text-[color:var(--text-muted)]" />}
            label="Longest streak"
            value={`${reading.longestStreakDays}d`}
            sub={
              reading.currentStreakDays > 0 ? `current ${reading.currentStreakDays}d` : 'current 0d'
            }
          />
        </div>
      )}
    </ChartFrame>
  );
}

function Stat({
  icon,
  label,
  value,
  sub,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <div className="rounded-md border border-[color:var(--n-200)] bg-[color:var(--n-100)] px-3 py-2">
      <div className="flex items-center gap-1 text-xs text-[color:var(--text-muted)]">
        {icon}
        {label}
      </div>
      <Numeric as="div" variant="mono" className="mt-1 text-lg font-semibold">
        {value}
      </Numeric>
      {sub ? <div className="text-[10px] text-[color:var(--text-muted)]">{sub}</div> : null}
    </div>
  );
}
