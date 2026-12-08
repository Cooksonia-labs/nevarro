import { Link } from 'react-router-dom';

/**
 * What a Free user sees where a Pro feature would be.
 *
 * Soft by design: it names the specific feature that's locked and offers a way
 * out, rather than throwing an error at someone who did nothing wrong.
 *
 * `variant="replace"` stands in for the content; `variant="inline"` sits beside
 * content that still renders. Uses no new icons — the curated set is exactly
 * ten glyphs and adding one means deleting one.
 *
 * Note this only ever appears while `PLAN_ENFORCEMENT` is on server-side, which
 * it is not yet. That's why the tests fabricate the 403 rather than relying on
 * the server to produce one.
 *
 * There is no checkout during beta — no payment provider is wired up at all — so
 * this deliberately offers information rather than a buy button. A button that
 * can only ever fail is worse than no button: it reads to the user as a payment
 * that went wrong.
 */
export function UpgradePanel({
  feature,
  variant = 'inline',
}: {
  /** The specific thing that's locked, named in the copy. */
  feature: string;
  variant?: 'inline' | 'replace';
}) {
  return (
    <div
      data-testid="upgrade-panel"
      className={
        'rounded-2xl border border-[color:var(--n-200)] bg-[color:var(--n-100)] p-5 ' +
        (variant === 'replace' ? 'text-center' : '')
      }
    >
      <p className="text-sm font-semibold text-[color:var(--n-900)]">{feature} is a Pro feature</p>
      <p className="mt-1 text-sm text-[color:var(--text-muted)]">
        Pro adds the cost graphs, cancel candidates, the reading heatmap and CSV export, plus
        unlimited stacks, one-click unsubscribe, listening and new-edition alerts. Paid plans
        aren&apos;t open during the beta — everything here is free while we test.
      </p>
      <div
        className={
          'mt-4 flex flex-wrap items-center gap-3 ' +
          (variant === 'replace' ? 'justify-center' : '')
        }
      >
        <Link
          to="/pricing"
          className="text-sm font-medium text-[color:var(--accent)] hover:underline"
        >
          See what&apos;s included →
        </Link>
      </div>
    </div>
  );
}
