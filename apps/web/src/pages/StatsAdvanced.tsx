import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Skeleton } from '@nevarro/ui';
import { useAuth, useReadingHeatmap } from '@nevarro/hooks';
import type { StatsRange } from '@nevarro/api-client';
import { ThemeToggle } from '../components/ThemeToggle';
import { ChartFrame } from '../components/stats/ChartFrame';
import { CsvExportButton } from '../components/stats/CsvExportButton';
import { DateRangePicker } from '../components/stats/DateRangePicker';
import { ReadingHeatmap } from '../components/stats/ReadingHeatmap';
import { PrintFooter } from '../components/PrintFooter';
import { comeBackInLabel, EmptyWidget } from '../components/stats/EmptyWidget';
import { DAY_LABELS, formatSeconds } from '../lib/heatmap';
import { UpgradePanel } from '../components/plan/UpgradePanel';
import { isUpgradeRequired } from '../lib/plan';
import { downloadCsv, toCsv } from '../lib/csv';
import { useDocumentTitle } from '../lib/page-meta';

const HEATMAP_MIN_DAYS = 7;

export function StatsAdvancedPage() {
  useDocumentTitle('Advanced stats');
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [range, setRange] = useState<StatsRange>('30d');
  const heatmapQuery = useReadingHeatmap(range);

  if (!user) return null;

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const data = heatmapQuery.data;
  const totalLabel =
    data && data.totalReadingSeconds > 0 ? formatSeconds(data.totalReadingSeconds) : '0m';
  const hottestLabel =
    data && data.hottest
      ? `${DAY_LABELS[data.hottest.dayOfWeek]} ${String(data.hottest.hour).padStart(2, '0')}:00`
      : '—';

  const handleExport = () => {
    if (!data) return;
    const rows: Array<{ day: string; hour: number; seconds: number }> = [];
    for (let d = 0; d < 7; d += 1) {
      for (let h = 0; h < 24; h += 1) {
        const seconds = data.cells[d]?.[h] ?? 0;
        if (seconds > 0) rows.push({ day: DAY_LABELS[d]!, hour: h, seconds });
      }
    }
    const csv = toCsv(rows, [
      { header: 'Day of week', value: (r) => r.day },
      { header: 'Hour (UTC)', value: (r) => r.hour },
      { header: 'Reading seconds', value: (r) => r.seconds },
    ]);
    downloadCsv(`nevarro-reading-heatmap-${range}.csv`, csv);
  };

  return (
    <main className="mx-auto flex h-full max-w-5xl flex-col gap-6 p-6 print:max-w-none print:gap-3 print:p-4">
      <header className="flex flex-wrap items-center justify-between gap-y-2 print:border-b print:border-[color:var(--n-300)] print:pb-3">
        <div className="flex items-center gap-3">
          <Link
            to="/stats"
            aria-label="Back to stats"
            className="inline-flex items-center gap-1 rounded border border-[color:var(--n-300)] px-2 py-1 text-xs hover:bg-[color:var(--n-100)] print:hidden"
          >
            <ArrowLeft size={14} /> Stats
          </Link>
          <h1 className="text-xl font-semibold">Advanced</h1>
          <span className="rounded-sm bg-[color:var(--accent)] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[color:var(--n-50)] print:hidden">
            Pro
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <DateRangePicker value={range} onChange={setRange} />
          <ThemeToggle />
          <button
            type="button"
            onClick={handleLogout}
            className="rounded border border-[color:var(--n-300)] px-2 py-1 text-xs hover:bg-[color:var(--n-100)]"
          >
            Sign out
          </button>
        </div>
      </header>

      <ChartFrame
        title="Reading time by day × hour"
        hero={{ value: totalLabel, label: `reading time, ${range}` }}
        caption={`Peak ${hottestLabel}`}
        action={
          data && data.totalReadingSeconds > 0 ? <CsvExportButton onExport={handleExport} /> : null
        }
        bodyHeight={260}
      >
        {heatmapQuery.isLoading ? (
          <Skeleton height="100%" />
        ) : isUpgradeRequired(heatmapQuery.error) ? (
          // A Free user on a gated server. Never fires while PLAN_ENFORCEMENT
          // is off, which is why this branch is covered by a test that
          // fabricates the 403 rather than waiting for the server to send one.
          <UpgradePanel feature="The reading heatmap" variant="replace" />
        ) : heatmapQuery.error ? (
          <EmptyWidget message="Couldn't load the heatmap." />
        ) : data && data.uniqueDaysWithReading < HEATMAP_MIN_DAYS ? (
          (() => {
            const hint = comeBackInLabel(data.uniqueDaysWithReading, HEATMAP_MIN_DAYS);
            return (
              <EmptyWidget
                message="Not enough reading history yet for a meaningful heatmap."
                {...(hint ? { comeBackIn: hint } : {})}
              />
            );
          })()
        ) : data ? (
          <ReadingHeatmap cells={data.cells} />
        ) : null}
      </ChartFrame>
      <PrintFooter />
    </main>
  );
}
