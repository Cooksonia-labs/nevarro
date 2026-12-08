import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { Numeric, X } from '@nevarro/ui';
import { useStats } from '@nevarro/hooks';
import { useMotionEnabled } from '../../lib/delight/motion';
import { useKonami } from '../../lib/delight/use-konami';

/**
 * The hidden stats panel behind the Konami code (Task 4.13, step 6).
 *
 * A quiet little reward — a few reading numbers that don't get top billing
 * on the dashboard. Mount once inside the authed app; it reuses the shared
 * stats query, so opening it costs nothing extra.
 */
export function KonamiPanel() {
  const [open, setOpen] = useState(false);
  useKonami(() => setOpen(true));
  const statsQuery = useStats();
  const motionEnabled = useMotionEnabled();

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;

  const reading = statsQuery.data?.reading;
  const avgSeconds = reading?.averageReadTimeSeconds ?? null;
  const rows: Array<{ label: string; value: string }> = [
    { label: 'Current streak', value: `${reading?.currentStreakDays ?? 0}d` },
    { label: 'Longest streak', value: `${reading?.longestStreakDays ?? 0}d` },
    { label: 'Read this month', value: `${reading?.issuesReadThisMonth ?? 0}` },
    {
      label: 'Avg time on an issue',
      value: avgSeconds ? `${Math.max(1, Math.round(avgSeconds / 60))}m` : '—',
    },
  ];

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Hidden stats"
      data-testid="konami-panel"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4"
      onClick={() => setOpen(false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={[
          'w-full max-w-sm overflow-hidden rounded-xl border border-[color:var(--n-200)] bg-[color:var(--n-50)] shadow-xl',
          motionEnabled ? 'animate-milestone-pop' : '',
        ].join(' ')}
      >
        <div className="h-1.5 w-full" style={{ background: 'var(--accent)' }} />
        <div className="p-6">
          <div className="flex items-start justify-between">
            <div>
              <p className="font-mono text-xs text-[color:var(--text-muted)]">↑↑↓↓←→←→ B A</p>
              <h2 className="mt-1 text-lg font-bold text-[color:var(--n-900)]">You found it.</h2>
            </div>
            <button
              type="button"
              aria-label="Close"
              onClick={() => setOpen(false)}
              className="rounded p-1 text-[color:var(--text-muted)] hover:text-[color:var(--n-900)]"
            >
              <X size={16} />
            </button>
          </div>

          <dl className="mt-4 divide-y divide-[color:var(--n-200)]">
            {rows.map((row) => (
              <div key={row.label} className="flex items-center justify-between py-2">
                <dt className="text-sm text-[color:var(--n-600)]">{row.label}</dt>
                <dd className="text-sm font-semibold text-[color:var(--n-900)]">
                  <Numeric variant="mono">{row.value}</Numeric>
                </dd>
              </div>
            ))}
          </dl>

          <Link
            to="/stats/advanced"
            onClick={() => setOpen(false)}
            className="mt-4 inline-block text-xs text-[color:var(--accent)] hover:underline"
          >
            See the full picture →
          </Link>
        </div>
      </div>
    </div>,
    document.body,
  );
}
