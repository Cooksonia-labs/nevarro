import type { StatsRange } from '@nevarro/api-client';

export const STATS_RANGES: ReadonlyArray<{ value: StatsRange; label: string }> = [
  { value: '7d', label: '7d' },
  { value: '30d', label: '30d' },
  { value: '90d', label: '90d' },
  { value: '12mo', label: '12mo' },
];

interface Props {
  value: StatsRange;
  onChange: (next: StatsRange) => void;
  /** Optional id so a heading can label it. */
  id?: string;
}

/**
 * Shared range picker used across `/stats` and `/stats/advanced`. We
 * intentionally do not expose a "custom" calendar picker yet — none
 * of the current widgets accept arbitrary windows, so adding the UI
 * before the data is honest noise. When a server-side metric grows a
 * custom-range parameter, add a 5th chip + the picker here.
 */
export function DateRangePicker({ value, onChange, id }: Props) {
  return (
    <div
      role="group"
      aria-label="Date range"
      id={id}
      data-testid="date-range-picker"
      className="inline-flex items-center rounded-full border border-[color:var(--n-300)] bg-[color:var(--n-50)] p-0.5 text-xs"
    >
      {STATS_RANGES.map((r) => {
        const active = r.value === value;
        return (
          <button
            key={r.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(r.value)}
            data-active={active ? '' : undefined}
            className={
              active
                ? 'rounded-full bg-[color:var(--accent)] px-3 py-1 font-medium text-[color:var(--n-50)]'
                : 'rounded-full px-3 py-1 text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]'
            }
          >
            {r.label}
          </button>
        );
      })}
    </div>
  );
}
