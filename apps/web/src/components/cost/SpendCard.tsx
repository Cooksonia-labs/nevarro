import { Numeric } from '@nevarro/ui';
import type {
  MonthSpendPoint,
  SavingsSummary,
  SubscriptionSummaryValue,
} from '@nevarro/api-client';
import { formatDollars, formatPercent } from '../../lib/cost/format';
import { NewsletterLogo } from '../inbox/NewsletterLogo';
import { SpendSparkline } from './SpendSparkline';

interface Props {
  totalMonthlyCostCents: number;
  paidCount: number;
  freeCount: number;
  history: MonthSpendPoint[];
  /** Lowest cost-per-read paid sub (Task 6.1). */
  bestValue?: SubscriptionSummaryValue | null;
  /** Highest cost-per-read paid sub (Task 6.1). */
  worstValue?: SubscriptionSummaryValue | null;
  /** Cumulative savings from cancelling paid subs (Task 6.3). */
  savings?: SavingsSummary | null;
}

function ValueCell({
  label,
  value,
  tone,
}: {
  label: string;
  value: SubscriptionSummaryValue | null | undefined;
  tone: string;
}) {
  return (
    <div>
      <div className="text-[10px] font-medium uppercase tracking-wide text-[color:var(--text-muted)]">
        {label}
      </div>
      {value ? (
        <div className="mt-1 flex items-center gap-2">
          <NewsletterLogo
            domain={value.senderDomain}
            name={value.senderName}
            seed={value.senderDomain}
            size={28}
          />
          <div className="min-w-0">
            <div className="truncate text-sm font-medium text-[color:var(--n-900)]">
              {value.senderName}
            </div>
            <Numeric variant="tnum" className={`text-xs ${tone}`}>
              {formatDollars(value.costPerReadCents)}/read
            </Numeric>
          </div>
        </div>
      ) : (
        <div className="text-sm text-[color:var(--text-muted)]">—</div>
      )}
    </div>
  );
}

function lastTwoDelta(history: MonthSpendPoint[]): { deltaCents: number; rate: number | null } {
  if (history.length < 2) return { deltaCents: 0, rate: null };
  const last = history[history.length - 1]!.totalCents;
  const prev = history[history.length - 2]!.totalCents;
  const delta = last - prev;
  const rate = prev > 0 ? delta / prev : null;
  return { deltaCents: delta, rate };
}

export function SpendCard({
  totalMonthlyCostCents,
  paidCount,
  freeCount,
  history,
  bestValue,
  worstValue,
  savings,
}: Props) {
  const { deltaCents, rate } = lastTwoDelta(history);
  const total = paidCount + freeCount;
  const paidFrac = total === 0 ? 0 : paidCount / total;
  const freeFrac = total === 0 ? 0 : freeCount / total;

  const deltaIsUp = deltaCents > 0;
  const deltaIsDown = deltaCents < 0;
  // For spend, up is bad (red), down is good (green).
  const deltaToneClass = deltaIsUp
    ? 'text-[color:var(--danger)]'
    : deltaIsDown
      ? 'text-[color:var(--success)]'
      : 'text-[color:var(--text-muted)]';
  const deltaArrow = deltaIsUp ? '↑' : deltaIsDown ? '↓' : '·';
  const deltaLabel =
    deltaCents === 0
      ? 'flat vs last month'
      : `${formatDollars(Math.abs(deltaCents))}${rate !== null ? ` (${formatPercent(Math.abs(rate))})` : ''} vs last month`;

  return (
    <section
      aria-labelledby="spend-card-heading"
      data-testid="spend-card"
      className="rounded-lg border border-[color:var(--n-200)] bg-[color:var(--n-50)] p-6"
    >
      <header className="flex items-baseline justify-between">
        <h2
          id="spend-card-heading"
          className="text-xs font-medium uppercase tracking-wide text-[color:var(--text-muted)]"
        >
          This month
        </h2>
        <div className="flex flex-col items-end gap-0.5">
          {/* "active", and pluralised. This counts subscriptions still being
              delivered, while the list below counts every row including the
              ones you've stopped — so an unqualified number here read as a
              contradiction ("1 subscriptions" beside "Showing 2 of 2"). */}
          <span className="text-xs text-[color:var(--text-muted)]">
            {paidCount + freeCount > 0
              ? `${paidCount + freeCount} active subscription${paidCount + freeCount === 1 ? '' : 's'}`
              : 'no active subscriptions'}
          </span>
          {savings && savings.cancelCount > 0 ? (
            <Numeric
              variant="tnum"
              data-testid="spend-card-savings"
              className="text-xs font-medium text-[color:var(--success)]"
            >
              Saved {formatDollars(savings.totalSavedCents)} by cancelling
            </Numeric>
          ) : null}
        </div>
      </header>

      <div className="mt-3 flex items-end justify-between gap-6">
        <div>
          <Numeric
            as="div"
            variant="mono"
            className="text-5xl font-semibold leading-none tracking-tight text-[color:var(--n-900)]"
          >
            <span data-testid="spend-card-total">{formatDollars(totalMonthlyCostCents)}</span>
          </Numeric>
          <div className={`mt-2 flex items-center gap-1.5 text-xs ${deltaToneClass}`}>
            <span aria-hidden className="font-mono">
              {deltaArrow}
            </span>
            <Numeric variant="tnum" data-testid="spend-card-delta">
              {deltaLabel}
            </Numeric>
          </div>
        </div>
        <div className="flex flex-col items-end gap-1">
          <SpendSparkline data={history} width={200} height={48} />
          <span className="text-[10px] uppercase tracking-wide text-[color:var(--text-muted)]">
            last {history.length} months
          </span>
        </div>
      </div>

      {total > 0 ? (
        <div className="mt-5">
          <div
            role="img"
            aria-label={`${paidCount} paid and ${freeCount} free subscriptions`}
            className="flex h-1.5 w-full overflow-hidden rounded-full bg-[color:var(--n-200)]"
          >
            <div
              className="h-full bg-[color:var(--chart-paid)]"
              style={{ width: `${paidFrac * 100}%` }}
            />
            <div
              className="h-full bg-[color:var(--chart-free)]"
              style={{ width: `${freeFrac * 100}%` }}
            />
          </div>
          <div className="mt-2 flex items-center gap-4 text-xs text-[color:var(--text-muted)]">
            <span className="flex items-center gap-1.5">
              <span
                aria-hidden
                className="inline-block h-2 w-2 rounded-sm bg-[color:var(--chart-paid)]"
              />
              <Numeric variant="tnum">
                {paidCount} paid · {formatDollars(totalMonthlyCostCents)}/mo
              </Numeric>
            </span>
            <span className="flex items-center gap-1.5">
              <span
                aria-hidden
                className="inline-block h-2 w-2 rounded-sm bg-[color:var(--chart-free)]"
              />
              <Numeric variant="tnum">{freeCount} free</Numeric>
            </span>
          </div>
        </div>
      ) : null}

      {bestValue || worstValue ? (
        <div
          data-testid="spend-card-value"
          className="mt-5 grid grid-cols-2 gap-4 border-t border-[color:var(--n-200)] pt-4"
        >
          <ValueCell label="Best value" value={bestValue} tone="text-[color:var(--success)]" />
          <ValueCell label="Worst value" value={worstValue} tone="text-[color:var(--danger)]" />
        </div>
      ) : null}
    </section>
  );
}
