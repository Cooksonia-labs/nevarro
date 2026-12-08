import { Link } from 'react-router-dom';
import { usePlan } from '@nevarro/hooks';
import { PAYWALL } from '../../lib/paywall';

interface Props {
  onExport: () => void;
  disabled?: boolean;
  label?: string;
}

/**
 * CSV export is intentionally a quiet secondary action — a small
 * outlined chip in the chart frame header, not a primary CTA. Labelled
 * "Export CSV" by default; pass a shorter label when space is tight.
 *
 * Pro-only **only if a paywall is ever switched on** (`lib/paywall.ts`), and gated here rather than at the
 * call sites: the CSV is generated in the browser from data the page already
 * holds, so there is no request for a server guard to refuse. This component is
 * the only choke point, and gating it once means all three call sites inherit
 * the rule instead of each remembering it.
 *
 * With `PAYWALL` off — the open-source default — the gate is open to everyone.
 * It is one of only two places in the client that could withhold a feature
 * regardless of the server's `PLAN_ENFORCEMENT` flag.
 */
export function CsvExportButton({ onExport, disabled, label = 'Export CSV' }: Props) {
  const { isFree } = usePlan();

  // One of exactly two places in the client that withheld a feature from Free
  // accounts regardless of `PLAN_ENFORCEMENT` (the other is the cost-per-read
  // figure in `cost/SubscriptionRow`). Both are open while `PAYWALL` is off.
  if (PAYWALL && isFree) {
    return (
      <Link
        to="/pricing"
        data-testid="csv-export-locked"
        title="CSV export is a Pro feature"
        className="rounded border border-dashed border-[color:var(--n-300)] px-2 py-0.5 text-[11px] text-[color:var(--text-muted)] hover:bg-[color:var(--n-100)] print:hidden"
      >
        {label} · Pro
      </Link>
    );
  }

  return (
    <button
      type="button"
      onClick={onExport}
      disabled={disabled}
      data-testid="csv-export"
      className="rounded border border-[color:var(--n-300)] bg-[color:var(--n-50)] px-2 py-0.5 text-[11px] text-[color:var(--n-700)] hover:bg-[color:var(--n-100)] disabled:cursor-not-allowed disabled:opacity-50 print:hidden"
    >
      {label}
    </button>
  );
}
