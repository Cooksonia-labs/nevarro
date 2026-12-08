import { useMemo } from 'react';
import { DAY_LABELS, formatSeconds, intensity } from '../../lib/heatmap';

interface Props {
  /** cells[dayOfWeek][hour] in seconds. */
  cells: number[][];
}

const HOUR_LABELS = [
  '0',
  '',
  '',
  '',
  '',
  '',
  '6',
  '',
  '',
  '',
  '',
  '',
  '12',
  '',
  '',
  '',
  '',
  '',
  '18',
  '',
  '',
  '',
  '',
  '',
];

/**
 * 7×24 reading heatmap painted with a single-hue ramp keyed to the
 * brand accent. No rainbow — the eye should compare intensities, not
 * decode hues. Hover any cell to see the exact total.
 */
export function ReadingHeatmap({ cells }: Props) {
  const max = useMemo(() => Math.max(0, ...cells.flat()), [cells]);

  return (
    <div data-testid="reading-heatmap" className="flex h-full w-full flex-col">
      <div className="flex">
        <div className="w-10 shrink-0" />
        <div className="grid flex-1 gap-px [grid-template-columns:repeat(24,minmax(0,1fr))]">
          {HOUR_LABELS.map((h, i) => (
            <div
              key={i}
              className="text-center text-[10px] leading-none text-[color:var(--text-muted)]"
            >
              {h}
            </div>
          ))}
        </div>
      </div>
      <div className="mt-1 flex flex-1 flex-col gap-px">
        {cells.map((row, day) => (
          <div key={day} className="flex flex-1 items-center">
            <div className="w-10 shrink-0 text-[10px] uppercase tracking-wide text-[color:var(--text-muted)]">
              {DAY_LABELS[day]}
            </div>
            <div className="grid h-full flex-1 gap-px [grid-template-columns:repeat(24,minmax(0,1fr))]">
              {row.map((value, hour) => {
                const i = intensity(value, max);
                const title =
                  value === 0
                    ? `${DAY_LABELS[day]} ${hour}:00 — no reading`
                    : `${DAY_LABELS[day]} ${hour}:00 — ${formatSeconds(value)}`;
                return (
                  <div
                    key={hour}
                    role="img"
                    aria-label={title}
                    title={title}
                    data-day={day}
                    data-hour={hour}
                    data-value={value}
                    className="h-full w-full rounded-[2px] bg-[color:var(--accent)]"
                    style={{ opacity: value === 0 ? 0.06 : 0.15 + i * 0.85 }}
                  />
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
