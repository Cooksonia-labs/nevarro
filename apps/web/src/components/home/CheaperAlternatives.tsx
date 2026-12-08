import { Link } from 'react-router-dom';
import { HomeIcons } from '@nevarro/ui';
import { UpgradePanel } from '../plan/UpgradePanel';
import { isUpgradeRequired } from '../../lib/plan';
import { useAlternatives, useSubscriptions } from '@nevarro/hooks';
import type { AlternativeSender, SubscriptionListItem } from '@nevarro/api-client';
import { formatDollars, formatDollarsCompact, formatPercent } from '../../lib/cost/format';
import { rankByValue } from './subscription-value';
import { SenderAvatar } from './SenderAvatar';

/**
 * "Cheaper alternatives" — for the user's single worst-value paid subscription,
 * surface a couple of similar senders that cost less (the recommender's
 * per-sender alternatives). Shared by the Money and Discover spaces, so it owns
 * both hooks (each is cached/shared, so mounting it twice costs nothing) and
 * self-omits when there's no paid sub worth swapping or the sender has no
 * embedding/matches. Compare/swap deep-links to the existing /subscriptions
 * page, which owns the real swap cascade.
 */
export function CheaperAlternatives() {
  const { data } = useSubscriptions();
  const subs = data?.subscriptions ?? [];
  const worstPaid =
    rankByValue(subs).find((r) => r.meta.verdict === 'cancel' && r.sub.monthlyCostCents > 0)?.sub ??
    null;
  const { data: alt, error: altError } = useAlternatives(worstPaid?.senderId ?? null, 2);
  const alternatives = alt?.alternatives ?? [];

  // Free user on a gated server. Checked before the empty-list bail-out below:
  // a 403 yields no alternatives, so without this the section would silently
  // vanish rather than explaining why. Never fires while PLAN_ENFORCEMENT is
  // off, so it's covered by a test that fabricates the 403.
  if (worstPaid && isUpgradeRequired(altError)) {
    return (
      <section className="mb-11">
        <UpgradePanel feature="Cheaper alternatives" />
      </section>
    );
  }

  if (!worstPaid || alternatives.length === 0) return null;

  return (
    <section className="mb-11">
      <div className="mb-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="flex items-center gap-2 text-[13px] font-bold uppercase tracking-wide text-[color:var(--text-muted)]">
          <span className="inline-flex text-[color:var(--text-muted)]">
            <HomeIcons.ArrowLeftRight size={15} strokeWidth={1.8} />
          </span>
          Cheaper alternatives
        </h2>
        <span className="text-[11px] text-[color:var(--text-muted)]">
          for {worstPaid.senderName}
        </span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {alternatives.map((a) => (
          <AlternativeCard key={a.id} from={worstPaid} alt={a} />
        ))}
      </div>
    </section>
  );
}

function AlternativeCard({ from, alt }: { from: SubscriptionListItem; alt: AlternativeSender }) {
  const altCost =
    alt.costCents === null || alt.costCents === 0 ? 'free' : `${formatDollars(alt.costCents)}/mo`;
  const saveYearCents = Math.max(0, from.monthlyCostCents - (alt.costCents ?? 0)) * 12;
  return (
    <div className="rounded-2xl border border-[color:var(--n-200)] bg-[color:var(--n-100)] p-4">
      <div className="flex items-start gap-2.5">
        <SenderAvatar id={alt.id} name={alt.fromName} domain={alt.domain} size={36} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-[color:var(--n-900)]">
            {from.senderName} → {alt.fromName}
          </div>
          <div className="mt-0.5 text-xs text-[color:var(--text-muted)]">
            {formatPercent(alt.similarityScore)} similar · {altCost}
          </div>
        </div>
        {saveYearCents > 0 ? (
          <span className="flex-none text-sm font-bold text-[color:var(--success)]">
            Save {formatDollarsCompact(saveYearCents)}/yr
          </span>
        ) : null}
      </div>
      <Link
        to="/subscriptions"
        className="mt-3 inline-flex rounded-lg bg-[color:var(--accent)] px-3 py-1.5 text-xs font-semibold text-[color:var(--n-50)] hover:opacity-90"
      >
        Compare &amp; swap
      </Link>
    </div>
  );
}
