import { Line, LineChart, ResponsiveContainer } from 'recharts';
import { Numeric } from '@nevarro/ui';
import { chartCssVars } from '../../lib/chart-colors';
import type { StatsTopSender as TopSender } from '@nevarro/api-client';
import { ChartFrame } from './ChartFrame';
import { CsvExportButton } from './CsvExportButton';
import { EmptyWidget } from './EmptyWidget';
import { downloadCsv, toCsv } from '../../lib/csv';

interface Props {
  senders: TopSender[];
}

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins === 0 ? `${hours}h` : `${hours}h ${remMins}m`;
}

export function TopSendersCard({ senders }: Props) {
  const heroName = senders[0]?.senderName ?? '—';
  const totalSeconds = senders.reduce((acc, s) => acc + s.totalReadingSeconds, 0);

  const handleExport = () => {
    const csv = toCsv(senders, [
      { header: 'Sender', value: (s) => s.senderName },
      { header: 'Email', value: (s) => s.fromEmail },
      { header: 'Reading seconds (12w)', value: (s) => s.totalReadingSeconds },
      { header: 'Issues read (12w)', value: (s) => s.issuesRead },
    ]);
    downloadCsv('nevarro-top-senders.csv', csv);
  };

  return (
    <ChartFrame
      title="Top senders"
      hero={{ value: heroName, label: 'biggest read 12w' }}
      caption={`${formatDuration(totalSeconds)} reading time, 12w`}
      action={senders.length > 0 ? <CsvExportButton onExport={handleExport} /> : null}
      bodyHeight={senders.length > 0 ? Math.min(senders.length * 36, 360) : 120}
    >
      {senders.length === 0 ? (
        <EmptyWidget message="Read a few issues — your biggest senders will surface here." />
      ) : (
        <ol className="h-full space-y-1">
          {senders.map((s, idx) => (
            <li
              key={s.senderId}
              data-testid={`top-sender-${s.senderId}`}
              className="flex items-center gap-3 rounded-md border border-transparent px-2 py-1.5 hover:border-[color:var(--n-200)]"
            >
              <Numeric
                variant="mono"
                className="w-5 text-right text-xs text-[color:var(--text-muted)]"
              >
                {idx + 1}
              </Numeric>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-[color:var(--n-900)]">
                  {s.senderName}
                </div>
                <Numeric as="div" variant="tnum" className="text-xs text-[color:var(--text-muted)]">
                  {formatDuration(s.totalReadingSeconds)} · {s.issuesRead}{' '}
                  {s.issuesRead === 1 ? 'issue' : 'issues'}
                </Numeric>
              </div>
              <div className="h-7 w-24 shrink-0">
                <ResponsiveContainer
                  width="100%"
                  height="100%"
                  initialDimension={{ width: 96, height: 28 }}
                >
                  <LineChart
                    data={s.sparkline.map((v, i) => ({ week: i, value: v }))}
                    margin={{ top: 2, right: 2, bottom: 2, left: 2 }}
                  >
                    <Line
                      type="monotone"
                      dataKey="value"
                      stroke={chartCssVars.accent}
                      strokeWidth={1.5}
                      dot={false}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </li>
          ))}
        </ol>
      )}
    </ChartFrame>
  );
}
