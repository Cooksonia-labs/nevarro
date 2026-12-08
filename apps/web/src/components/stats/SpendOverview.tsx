import { useMemo } from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { Numeric } from '@nevarro/ui';
import { chartCssVars } from '../../lib/chart-colors';
import type { StatsSpendOverview as Spend } from '@nevarro/api-client';
import { ChartFrame } from './ChartFrame';
import { CsvExportButton } from './CsvExportButton';
import { EmptyWidget } from './EmptyWidget';
import { downloadCsv, toCsv } from '../../lib/csv';

interface Props {
  spend: Spend;
}

function formatDollars(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function SpendOverviewCard({ spend }: Props) {
  const data = useMemo(
    () => [
      { name: 'Paid', value: spend.paidCount, color: chartCssVars.paid },
      { name: 'Free', value: spend.freeCount, color: chartCssVars.free },
    ],
    [spend.paidCount, spend.freeCount],
  );

  const totalSubs = spend.paidCount + spend.freeCount;
  const isEmpty = totalSubs === 0;

  const handleExport = () => {
    const csv = toCsv(spend.breakdown, [
      { header: 'Sender', value: (b) => b.senderName },
      { header: 'Monthly cost (USD)', value: (b) => (b.monthlyCostCents / 100).toFixed(2) },
    ]);
    downloadCsv('nevarro-spend.csv', csv);
  };

  return (
    <ChartFrame
      title="Spend overview"
      hero={{ value: formatDollars(spend.totalMonthlyCostCents), label: 'per month' }}
      caption={`${totalSubs} ${totalSubs === 1 ? 'subscription' : 'subscriptions'}`}
      action={spend.breakdown.length > 0 ? <CsvExportButton onExport={handleExport} /> : null}
      bodyHeight={160}
    >
      {isEmpty ? (
        <EmptyWidget message="No subscriptions yet — connect a sender to see spend here." />
      ) : (
        <div className="grid h-full grid-cols-1 gap-4 md:grid-cols-2">
          <ResponsiveContainer
            width="100%"
            height="100%"
            initialDimension={{ width: 300, height: 160 }}
          >
            <PieChart>
              <Pie
                data={data}
                dataKey="value"
                nameKey="name"
                innerRadius="55%"
                outerRadius="85%"
                stroke="none"
                paddingAngle={2}
                isAnimationActive={false}
              >
                {data.map((entry) => (
                  <Cell key={entry.name} fill={entry.color} />
                ))}
              </Pie>
              <Tooltip
                contentStyle={{
                  backgroundColor: chartCssVars.tooltipBg,
                  color: chartCssVars.tooltipFg,
                  border: `1px solid ${chartCssVars.grid}`,
                  borderRadius: '6px',
                  fontSize: '12px',
                }}
                itemStyle={{ color: chartCssVars.tooltipFg }}
              />
            </PieChart>
          </ResponsiveContainer>

          <ul className="flex flex-col justify-center gap-2 text-sm">
            <li className="flex items-center gap-2">
              <span
                aria-hidden
                className="inline-block h-3 w-3 rounded-sm"
                style={{ backgroundColor: chartCssVars.paid }}
              />
              <Numeric variant="tnum">
                <span data-testid="spend-paid-count" className="font-medium">
                  {spend.paidCount}
                </span>{' '}
                <span className="text-[color:var(--text-muted)]">paid</span>
              </Numeric>
            </li>
            <li className="flex items-center gap-2">
              <span
                aria-hidden
                className="inline-block h-3 w-3 rounded-sm"
                style={{ backgroundColor: chartCssVars.free }}
              />
              <Numeric variant="tnum">
                <span data-testid="spend-free-count" className="font-medium">
                  {spend.freeCount}
                </span>{' '}
                <span className="text-[color:var(--text-muted)]">free</span>
              </Numeric>
            </li>
            {spend.breakdown.length > 0 ? (
              <li className="mt-1 text-xs text-[color:var(--text-muted)]">
                Top:{' '}
                <span className="text-[color:var(--n-900)]">{spend.breakdown[0]!.senderName}</span>{' '}
                <Numeric variant="mono" className="text-[color:var(--text-muted)]">
                  {formatDollars(spend.breakdown[0]!.monthlyCostCents)}/mo
                </Numeric>
              </li>
            ) : null}
          </ul>
        </div>
      )}
    </ChartFrame>
  );
}
