import { Link } from 'react-router-dom';
import { Numeric } from '@nevarro/ui';
import { usePlan } from '@nevarro/hooks';
import type { SubscriptionListItem } from '@nevarro/api-client';
import { PAYWALL } from '../../lib/paywall';
import { formatDollars, formatPercent, quartileToneClass } from '../../lib/cost/format';
import { deliverySourceCopy } from '../../lib/cost/delivery-source';
import { publicSenderDomain } from '../../lib/cost/synthetic-sender';
import { NewsletterLogo } from '../inbox/NewsletterLogo';

interface Props {
  sub: SubscriptionListItem;
  costPerReadQuartile: 1 | 2 | 3 | 4 | null;
  onReview?: (sub: SubscriptionListItem) => void;
}

/**
 * Row UI emphasises value over price: cost-per-read is the prominent
 * column and is tinted by quartile (green → red) so bad-value subs
 * stand out. Annual projection lives in a hover tooltip on the price.
 */
export function SubscriptionRow({ sub, costPerReadQuartile, onReview }: Props) {
  const isPaid = sub.monthlyCostCents > 0;
  const annualDollars = (sub.monthlyCostCents * 12) / 100;
  const annualTooltip = isPaid
    ? `× 12 = $${annualDollars.toFixed(annualDollars >= 100 ? 0 : 2)}/yr`
    : 'Free';

  // Cost-per-read is free for everyone; it is Pro-only only if `PAYWALL` is ever
  // switched on. `GET /subscriptions` deliberately stays open — it backs the Free
  // spend overview, and `costPerReadCents` already uses `null` for "not enough
  // reads yet", so redacting server-side would overload that null and tell a
  // heavy reader something false. So the gate lives here.
  const { isFree } = usePlan();
  const cpr = sub.costPerReadCents;
  const cprText = cpr === null ? (isPaid ? 'no reads' : '—') : `${formatDollars(cpr)} per read`;
  const cprTone =
    cpr === null || costPerReadQuartile === null
      ? 'text-[color:var(--text-muted)]'
      : quartileToneClass(costPerReadQuartile);

  const readRate = sub.readRate;
  const readRateText = readRate === null ? '—' : `${formatPercent(readRate)} read rate`;

  // Synthetic senders (the welcome issue, web clips, imports) live on
  // `*.flimsi.local`, which resolves nowhere and is not a name to show anyone.
  const publicDomain = publicSenderDomain(sub.senderDomain);

  // "Active" is not written here because the row never wrote it — an unbadged
  // row already reads as running, and adding the word only to qualify it would
  // make every healthy subscription noisier to say the same thing.
  const { label: deliveryLabel } = deliverySourceCopy(
    sub.deliverySource,
    sub.deliverySourceInferred,
  );

  return (
    <li
      data-testid="subscription-row"
      data-sender-id={sub.senderId}
      className="grid grid-cols-[1fr_auto_auto_auto] items-center gap-6 border-t border-[color:var(--n-200)] px-2 py-3 first:border-t-0 hover:bg-[color:var(--n-100)]"
    >
      <div className="flex min-w-0 items-center gap-3">
        <NewsletterLogo
          domain={sub.senderDomain}
          name={sub.senderName}
          seed={sub.senderId}
          size={36}
        />
        <div className="min-w-0">
          <div className="truncate text-sm font-medium text-[color:var(--n-900)]">
            {sub.senderName}
          </div>
          <div className="mt-0.5 flex items-center gap-2 text-xs text-[color:var(--text-muted)]">
            {publicDomain ? <span className="truncate">{publicDomain}</span> : null}
            {sub.category ? (
              <>
                <span aria-hidden>·</span>
                <span>{sub.category}</span>
              </>
            ) : null}
            {sub.status === 'PAUSED' ? (
              // Says what we can actually promise. The status stays PAUSED on
              // purpose — `unsubscribe/cascade.ts` refuses to write
              // UNSUBSCRIBED because that would claim the publisher accepted,
              // which we cannot know. But "Paused" is an internal state name:
              // after clicking "Unsubscribe" it reads as a different, weaker
              // action than the one taken. This names the guarantee instead.
              <span
                title="Nevarro has stopped delivering this. If the publisher runs its own list, their unsubscribe may still be processing."
                className="rounded-sm bg-[color:var(--n-200)] px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-[color:var(--n-700)]"
              >
                Not delivering
              </span>
            ) : null}
            {deliveryLabel ? (
              <>
                <span aria-hidden>·</span>
                <span data-testid="delivery-source" data-source={sub.deliverySource}>
                  {deliveryLabel}
                </span>
              </>
            ) : null}
          </div>
          {sub.publisherSignupUrl ? (
            <a
              href={sub.publisherSignupUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="subscribe-directly"
              onClick={(e) => e.stopPropagation()}
              className="mt-1 inline-block text-xs font-medium text-[color:var(--accent)] hover:underline"
            >
              Subscribe directly →
            </a>
          ) : null}
        </div>
      </div>

      <div className="text-right" title={annualTooltip}>
        <Numeric as="div" variant="mono" className="text-sm font-medium text-[color:var(--n-900)]">
          {isPaid ? `${formatDollars(sub.monthlyCostCents)} / mo` : 'Free'}
        </Numeric>
        {isPaid ? (
          <Numeric
            as="div"
            variant="tnum"
            className="mt-0.5 text-[10px] text-[color:var(--text-muted)] opacity-0 transition-opacity duration-150 group-hover:opacity-100"
          >
            {annualTooltip}
          </Numeric>
        ) : null}
      </div>

      <div className="text-right">
        {PAYWALL && isFree ? (
          <Link
            to="/pricing"
            data-testid="cpr-locked"
            title="Cost-per-read is a Pro feature"
            className="text-sm font-medium text-[color:var(--text-muted)] hover:underline"
            onClick={(e) => e.stopPropagation()}
          >
            Pro
          </Link>
        ) : (
          <Numeric
            as="div"
            variant="mono"
            className={`text-sm font-medium ${cprTone}`}
            data-quartile={costPerReadQuartile ?? undefined}
          >
            {cprText}
          </Numeric>
        )}
        <Numeric
          as="div"
          variant="tnum"
          className="mt-0.5 text-[11px] text-[color:var(--text-muted)]"
        >
          {readRateText}
        </Numeric>
      </div>

      <div className="flex items-center justify-end">
        {onReview ? (
          <button
            type="button"
            onClick={() => onReview(sub)}
            className="rounded border border-[color:var(--n-300)] px-2 py-1 text-xs text-[color:var(--n-700)] hover:bg-[color:var(--n-200)]"
          >
            Review
          </button>
        ) : null}
      </div>
    </li>
  );
}
