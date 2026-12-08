import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  EmptyState,
  ErrorState,
  HomeIcons,
  LoadingState,
  NoSendersIllustration,
  Numeric,
} from '@nevarro/ui';
import { useSavings, useSubscriptions, useSubscriptionSummary } from '@nevarro/hooks';
import type { SubscriptionListItem } from '@nevarro/api-client';
import { useToast } from '../../lib/toast';
import { formatDollars, formatDollarsCompact, formatPercent } from '../../lib/cost/format';
import { CheaperAlternatives } from './CheaperAlternatives';
import { RetryButton } from './RetryButton';
import { SpaceIntroButton } from './space-intros/SpaceIntroButton';
import { SenderAvatar } from './SenderAvatar';
import { rankByValue, type RankedSubscription } from './subscription-value';

/**
 * The Money space — "Newsletters & spend". What you pay, what each subscription
 * is worth (a value verdict per sub), and what's worth pruning, all on the real
 * subscription/spend hooks (Tasks 6.1–6.3). This first slice is read-only
 * intelligence: the actual cancel / swap flows fire a three-tier unsubscribe
 * cascade and live on the existing `/subscriptions` manage page, so Cancel /
 * Swap / Review deep-link there rather than duplicating those side effects.
 * Bringing them inline is a tracked follow-up.
 */

/**
 * Darken a semantic verdict tone toward the page-text end so a bold-but-small
 * label still clears AA on its own light tint. `--n-950` flips per theme, so
 * this darkens the tone in light mode and lightens it in dark — matching the
 * app's avatar-chip convention (tinted bg + a darker same-hue foreground).
 */
function ink(toneVar: string): string {
  return `color-mix(in srgb, ${toneVar} 62%, var(--n-950))`;
}

export function MoneySpace() {
  const { showToast } = useToast();
  const subsQuery = useSubscriptions();
  const summaryQuery = useSubscriptionSummary();
  const savingsQuery = useSavings();

  const subs = subsQuery.data?.subscriptions ?? [];
  const ranked = rankByValue(subs);

  // Derive pruning + savings from the same value ranking the user sees, so the
  // "You could save" number and the "Worth pruning" list can never contradict
  // the visible Cancel verdicts. Worst score first, paid only (there's no money
  // to save by dropping a free sub).
  const pruneList = ranked.filter((r) => r.meta.verdict === 'cancel' && r.sub.monthlyCostCents > 0);

  if (subsQuery.isLoading) {
    return (
      <div className="mx-auto max-w-[860px] px-6 pb-24 pt-10 sm:px-10">
        <LoadingState ariaLabel="Loading your subscriptions" />
      </div>
    );
  }

  // A failed request must not read as "you have no subscriptions" — that is a
  // statement about the user's account, and it is wrong. Same shape as
  // DiscoverSpace, which already branches on isError.
  if (subsQuery.isError) {
    return (
      <div className="mx-auto max-w-[860px] px-6 pb-24 pt-10 sm:px-10">
        <ErrorState
          title="Couldn’t load your subscriptions"
          cta={<RetryButton onClick={() => subsQuery.refetch()} />}
        />
      </div>
    );
  }

  if (subs.length === 0) {
    return (
      <div className="mx-auto max-w-[860px] px-6 pb-24 pt-10 sm:px-10">
        <EmptyState
          variant="first-run"
          illustration={<NoSendersIllustration />}
          title="No subscriptions yet"
          description="Once you follow a few newsletters, this is where you’ll see what you pay, what each one is worth, and what’s worth cutting."
          cta={
            <Link
              to="/recommendations"
              className="inline-flex rounded-md bg-[color:var(--accent)] px-4 py-2 text-sm font-medium text-[color:var(--n-50)] hover:opacity-90"
            >
              Browse newsletters →
            </Link>
          }
        />
      </div>
    );
  }

  const summary = summaryQuery.data;
  const monthlyCents = summary?.totalMonthlyCents ?? subsQuery.data?.totalMonthlyCostCents ?? 0;
  const trendCents =
    summary && summary.lastMonthTotalCents > 0
      ? summary.totalMonthlyCents - summary.lastMonthTotalCents
      : null;
  const couldSaveYearCents = pruneList.reduce((sum, r) => sum + r.sub.monthlyCostCents, 0) * 12;
  const savedCents = savingsQuery.data?.totalSavedCents ?? 0;
  const cancelCount = savingsQuery.data?.cancelCount ?? 0;

  return (
    <div className="mx-auto max-w-[860px] px-6 pb-24 pt-10 sm:px-10">
      <header className="mb-9">
        <div className="text-xs font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
          Newsletters · {subs.length} subscription{subs.length === 1 ? '' : 's'}
        </div>
        <h1 className="mt-1.5 text-3xl font-semibold tracking-tight text-[color:var(--n-900)]">
          What you pay for
        </h1>
        <div className="mt-3.5">
          <SpaceIntroButton label="How spend works" />
        </div>
      </header>

      {/* KPI row */}
      <div className="mb-11 grid gap-3 sm:grid-cols-3">
        <Kpi
          label="Monthly spend"
          value={formatDollarsCompact(monthlyCents)}
          tone="var(--spend)"
          detail={
            trendCents === null
              ? `${subsQuery.data?.paidCount ?? 0} paid`
              : trendCents === 0
                ? 'same as last month'
                : `${trendCents < 0 ? '↓' : '↑'} ${formatDollarsCompact(Math.abs(trendCents))} vs last month`
          }
          detailTone={trendCents !== null && trendCents < 0 ? 'var(--success)' : undefined}
        />
        <Kpi
          label="You could save"
          value={couldSaveYearCents > 0 ? `${formatDollarsCompact(couldSaveYearCents)}/yr` : '$0'}
          tone="var(--success)"
          detail={
            pruneList.length > 0
              ? `${pruneList.length} low-value sub${pruneList.length === 1 ? '' : 's'}`
              : 'nothing flagged'
          }
        />
        <Kpi
          label="Saved so far"
          value={formatDollarsCompact(savedCents)}
          tone={savedCents > 0 ? 'var(--success)' : 'var(--n-900)'}
          detail={cancelCount > 0 ? `${cancelCount} cancelled` : 'nothing cancelled yet'}
        />
      </div>

      {/* Ranked by value */}
      <section className="mb-11">
        <SectionLabel
          title="Ranked by value"
          note="priority score · how much you read it vs what it costs"
        />
        <ul className="flex flex-col gap-2.5">
          {ranked.map((r) => (
            <ValueRow key={r.sub.id} ranked={r} />
          ))}
        </ul>
      </section>

      {/* Worth pruning */}
      {pruneList.length > 0 ? (
        <section className="mb-11">
          <SectionLabel
            leadIcon={<HomeIcons.Scissors size={15} strokeWidth={1.8} />}
            leadTone="var(--danger)"
            title="Worth pruning"
            note="paid, low value for what you read"
          />
          <ul className="flex flex-col gap-2.5">
            {pruneList.slice(0, 5).map((r) => (
              <CleanupRow key={r.sub.id} sub={r.sub} />
            ))}
          </ul>
        </section>
      ) : null}

      {/* Cheaper alternatives (shared with Discover) */}
      <CheaperAlternatives />

      <div className="border-t border-[color:var(--n-200)] pt-6">
        <Link
          to="/subscriptions"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-[color:var(--accent)] hover:underline"
          onClick={() => showToast({ variant: 'info', message: 'Opening your subscriptions' })}
        >
          Manage all subscriptions
          <HomeIcons.ChevronRight size={16} strokeWidth={1.9} />
        </Link>
      </div>
    </div>
  );
}

function Kpi({
  label,
  value,
  tone,
  detail,
  detailTone,
}: {
  label: string;
  value: string;
  tone: string;
  detail: string;
  detailTone?: string | undefined;
}) {
  return (
    <div className="rounded-2xl border border-[color:var(--n-200)] bg-[color:var(--n-100)] p-4">
      <div className="text-[11px] font-bold uppercase tracking-wide" style={{ color: ink(tone) }}>
        {label}
      </div>
      <div className="mt-1.5 text-3xl font-semibold" style={{ color: ink(tone) }}>
        <Numeric variant="mono">{value}</Numeric>
      </div>
      <div
        className="mt-1 text-xs"
        style={{ color: detailTone ? ink(detailTone) : 'var(--text-muted)' }}
      >
        {detail}
      </div>
    </div>
  );
}

function SectionLabel({
  title,
  note,
  leadIcon,
  leadTone,
}: {
  title: string;
  note?: string;
  leadIcon?: ReactNode;
  leadTone?: string;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <h2 className="flex items-center gap-2 text-[13px] font-bold uppercase tracking-wide text-[color:var(--text-muted)]">
        {leadIcon ? (
          <span className="inline-flex" style={{ color: leadTone ?? 'var(--text-muted)' }}>
            {leadIcon}
          </span>
        ) : null}
        {title}
      </h2>
      {note ? <span className="text-[11px] text-[color:var(--text-muted)]">{note}</span> : null}
    </div>
  );
}

function ValueRow({ ranked }: { ranked: RankedSubscription }) {
  const { sub, score, meta } = ranked;
  const isPaid = sub.monthlyCostCents > 0;
  const costLabel = isPaid ? `${formatDollars(sub.monthlyCostCents)}/mo` : 'Free';
  const metaBits = [sub.category, costLabel].filter(Boolean).join(' · ');

  return (
    // The whole row links to the manage page. The verdict chip on the right is
    // a judgement, not a control (see `subscription-value.ts`) — so without a
    // link here the surface tells you a subscription is worth cutting and
    // offers no way to act on it.
    <li>
      <Link
        to="/subscriptions"
        aria-label={`${sub.senderName} — ${meta.label}. Manage your subscriptions.`}
        className="flex items-center gap-3.5 rounded-2xl border border-[color:var(--n-200)] bg-[color:var(--n-100)] px-4 py-3 transition-colors hover:bg-[color:var(--n-150)]"
      >
        <SenderAvatar id={sub.senderId} name={sub.senderName} domain={sub.senderDomain} size={44} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-[color:var(--n-900)]">
            {sub.senderName}
          </div>
          <div className="truncate text-xs text-[color:var(--text-muted)]">{metaBits}</div>
        </div>
        <div
          className="grid h-9 w-9 flex-none place-items-center rounded-xl text-[13px] font-bold"
          style={{
            backgroundColor: `color-mix(in srgb, ${meta.toneVar} 14%, transparent)`,
            color: ink(meta.toneVar),
          }}
          aria-hidden
        >
          {score === null ? '–' : score}
        </div>
        <span
          className="flex-none rounded-full px-3 py-1 text-[11px] font-bold"
          style={{
            backgroundColor: `color-mix(in srgb, ${meta.toneVar} 13%, transparent)`,
            color: ink(meta.toneVar),
          }}
        >
          {meta.label}
        </span>
      </Link>
    </li>
  );
}

function CleanupRow({ sub }: { sub: SubscriptionListItem }) {
  const openLabel = sub.readRate === null ? 'never opened' : `${formatPercent(sub.readRate)} open`;
  const cpr =
    sub.costPerReadCents === null
      ? 'no reads in 90 days'
      : `${formatDollars(sub.costPerReadCents)} per read`;
  return (
    <li className="flex items-center gap-3.5 rounded-2xl border border-[color:color-mix(in_srgb,var(--danger)_26%,var(--n-200))] bg-[color:color-mix(in_srgb,var(--danger)_5%,var(--n-100))] px-4 py-3">
      <SenderAvatar id={sub.senderId} name={sub.senderName} domain={sub.senderDomain} size={40} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold text-[color:var(--n-900)]">
          {sub.senderName}
        </div>
        <Numeric as="div" variant="tnum" className="mt-0.5 text-xs text-[color:var(--text-muted)]">
          {formatDollars(sub.monthlyCostCents)}/mo · {openLabel} · {cpr}
        </Numeric>
      </div>
      <Link
        to="/subscriptions"
        className="flex-none rounded-lg border border-[color:var(--n-300)] px-3 py-1.5 text-xs font-semibold hover:bg-[color:var(--n-200)]"
        style={{ color: ink('var(--danger)') }}
      >
        Review
      </Link>
    </li>
  );
}
