import { Numeric } from '@nevarro/ui';
import type { CancelCandidate } from '@nevarro/api-client';
import { formatDollars, formatPercent } from '../../lib/cost/format';

interface Props {
  candidates: CancelCandidate[];
  onCancel: (target: { senderId: string; senderName: string }) => void;
}

/**
 * "Consider cancelling" (Task 6.2): up to three paid subs the user has held
 * long enough to judge but barely opens (server-side criteria — paid, > 60
 * days subscribed, < 25% open rate over the last 30 days). Each card's Cancel
 * button opens the same unsubscribe flow used everywhere else.
 */
export function CancelCandidatesSection({ candidates, onCancel }: Props) {
  if (candidates.length === 0) return null;
  return (
    <section
      aria-labelledby="cancel-candidates-heading"
      data-testid="cancel-candidates-section"
      className="rounded-lg border border-[color:var(--n-200)] bg-[color:var(--n-100)] p-4"
    >
      <header className="flex items-baseline justify-between">
        <h2
          id="cancel-candidates-heading"
          className="text-sm font-semibold text-[color:var(--n-900)]"
        >
          Consider cancelling
        </h2>
        <span className="text-xs text-[color:var(--text-muted)]">
          Paid, but barely opened lately
        </span>
      </header>
      <ul className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-3">
        {candidates.map((c) => (
          <li
            key={c.subscriptionId}
            data-testid="cancel-candidate"
            data-sender-id={c.senderId}
            className="flex flex-col gap-2 rounded-md border border-[color:var(--n-200)] bg-[color:var(--n-50)] p-3"
          >
            <div className="min-w-0">
              <div className="truncate text-sm font-medium text-[color:var(--n-900)]">
                {c.senderName}
              </div>
              <Numeric
                as="div"
                variant="tnum"
                className="mt-0.5 text-xs text-[color:var(--text-muted)]"
              >
                {formatDollars(c.monthlyPriceCents)}/mo · {formatPercent(c.openRate)} open
              </Numeric>
              <Numeric as="div" variant="tnum" className="text-xs text-[color:var(--text-muted)]">
                {c.costPerReadCents === null
                  ? 'no reads in 30 days'
                  : `${formatDollars(c.costPerReadCents)} per read`}
              </Numeric>
            </div>
            <button
              type="button"
              onClick={() => onCancel({ senderId: c.senderId, senderName: c.senderName })}
              data-testid={`cancel-candidate-cancel-${c.senderId}`}
              className="self-start rounded border border-[color:var(--n-300)] bg-[color:var(--n-50)] px-2.5 py-1 text-xs font-medium text-[color:var(--danger)] hover:bg-[color:var(--n-200)]"
            >
              Cancel
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
