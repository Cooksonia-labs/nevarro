import { type ReactNode } from 'react';
import { Numeric } from '@nevarro/ui';

interface Props {
  /** Section label printed above the chart. */
  title: string;
  /** Hero number for the section — big tabular mono. */
  hero?: { label: string; value: string };
  /** Trailing right-side caption (e.g. range, units). */
  caption?: string;
  /** Quiet trailing action — used for CSV export. */
  action?: ReactNode;
  /** Height in px for the chart well. Charts inside should fill 100%. */
  bodyHeight?: number;
  children: ReactNode;
  className?: string;
}

/**
 * Wraps every chart in the stats surface so the section, hero number,
 * caption, and chart well are laid out and themed consistently. The
 * inner well does not paint a background — recharts renders directly
 * on the page surface so the palette stays calm and there is no need
 * for per-chart border overrides.
 *
 * Inside ChartFrame, only token-based colors should be used. The
 * `chartCssVars` helper provides the canonical lookups.
 */
export function ChartFrame({
  title,
  hero,
  caption,
  action,
  bodyHeight = 200,
  children,
  className,
}: Props) {
  return (
    <section
      data-testid="chart-frame"
      className={[
        'rounded-lg border border-[color:var(--n-200)] bg-[color:var(--n-50)] p-5 print:break-inside-avoid print:border-[color:var(--n-300)]',
        className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <header className="flex items-baseline justify-between gap-3">
        <h2 className="text-xs font-medium uppercase tracking-wide text-[color:var(--text-muted)]">
          {title}
        </h2>
        <div className="flex items-center gap-3">
          {caption ? (
            <span className="text-xs text-[color:var(--text-muted)]">{caption}</span>
          ) : null}
          {action}
        </div>
      </header>

      {hero ? (
        <div className="mt-2 flex items-baseline gap-3">
          <Numeric
            as="div"
            variant="mono"
            className="text-4xl font-semibold leading-none tracking-tight text-[color:var(--n-900)]"
          >
            {hero.value}
          </Numeric>
          <div className="text-xs text-[color:var(--text-muted)]">{hero.label}</div>
        </div>
      ) : null}

      <div className="mt-4" style={{ height: bodyHeight }}>
        {children}
      </div>
    </section>
  );
}
