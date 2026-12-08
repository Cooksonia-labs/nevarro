import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  EmptyState,
  ErrorState,
  LoadingState,
  NoDataIllustration,
  Numeric,
  Skeleton,
} from '@nevarro/ui';
import { useAuth, useStats } from '@nevarro/hooks';
import type { StatsRange } from '@nevarro/api-client';
import { ThemeToggle } from '../components/ThemeToggle';
import { SpendOverviewCard } from '../components/stats/SpendOverview';
import { ReadingHabitsCard } from '../components/stats/ReadingHabits';
import { TopSendersCard } from '../components/stats/TopSenders';
import { PrintFooter } from '../components/PrintFooter';
import { DateRangePicker } from '../components/stats/DateRangePicker';
import { useDocumentTitle } from '../lib/page-meta';

export function StatsPage() {
  useDocumentTitle('Stats');
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const statsQuery = useStats();
  // Range is rendered everywhere for surface consistency. The basic
  // stats endpoint currently fixes its windows (month / 12 weeks), so
  // the chosen value is preserved but does not yet re-query the basic
  // widgets. The advanced page is where it actively drives data.
  const [range, setRange] = useState<StatsRange>('30d');

  const heroValue = useMemo(() => {
    if (!statsQuery.data) return '—';
    return statsQuery.data.reading.issuesReadThisMonth.toLocaleString();
  }, [statsQuery.data]);

  if (!user) return null;

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <main className="mx-auto flex h-full max-w-5xl flex-col gap-6 p-6 print:max-w-none print:gap-3 print:p-4">
      <header className="flex flex-wrap items-center justify-between gap-y-2 print:border-b print:border-[color:var(--n-300)] print:pb-3">
        <div className="flex items-center gap-3">
          <Link
            to="/home"
            aria-label="Back to Home"
            className="inline-flex items-center gap-1 rounded border border-[color:var(--n-300)] px-2 py-1 text-xs hover:bg-[color:var(--n-100)] print:hidden"
          >
            <ArrowLeft size={14} /> Home
          </Link>
          <h1 className="text-xl font-semibold">Stats</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <DateRangePicker value={range} onChange={setRange} />
          <Link
            to="/stats/advanced"
            className="rounded border border-[color:var(--n-300)] px-2 py-1 text-xs text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]"
          >
            Advanced
          </Link>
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

      {/* Page-level hero number sets the tone for the dashboard. */}
      <section
        aria-labelledby="stats-hero"
        className="rounded-lg border border-[color:var(--n-200)] bg-[color:var(--n-50)] p-6"
      >
        <h2
          id="stats-hero"
          className="text-xs font-medium uppercase tracking-wide text-[color:var(--text-muted)]"
        >
          This month
        </h2>
        <div className="mt-2 flex items-baseline gap-3">
          <Numeric
            as="div"
            variant="mono"
            className="text-5xl font-semibold leading-none tracking-tight text-[color:var(--n-900)]"
          >
            {heroValue}
          </Numeric>
          <div className="text-xs text-[color:var(--text-muted)]">issues read</div>
        </div>
      </section>

      {statsQuery.isLoading ? (
        <LoadingState ariaLabel="Loading stats">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Skeleton height={160} />
            <Skeleton height={160} />
          </div>
          <Skeleton height={240} className="mt-4" />
        </LoadingState>
      ) : statsQuery.error ? (
        <ErrorState
          title="Couldn't load stats."
          description="Reload to try again."
          cta={
            <button
              type="button"
              onClick={() => statsQuery.refetch()}
              className="rounded border border-[color:var(--n-300)] bg-[color:var(--n-50)] px-3 py-1.5 text-sm font-medium text-[color:var(--n-900)] hover:bg-[color:var(--n-100)]"
            >
              Try again
            </button>
          }
        />
      ) : statsQuery.data && !statsQuery.data.hasAnyData ? (
        <EmptyState
          variant="first-run"
          illustration={<NoDataIllustration />}
          title="No reading data yet."
          description="Subscribe to a newsletter and read a few issues — your stats will show up here."
        />
      ) : statsQuery.data ? (
        <>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 print:grid-cols-1 print:gap-3">
            <SpendOverviewCard spend={statsQuery.data.spend} />
            <ReadingHabitsCard reading={statsQuery.data.reading} />
          </div>
          <TopSendersCard senders={statsQuery.data.topSenders} />
        </>
      ) : null}
      <PrintFooter />
    </main>
  );
}
