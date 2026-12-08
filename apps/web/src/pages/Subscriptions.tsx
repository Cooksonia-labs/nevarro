import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ErrorState, LoadingState, Skeleton } from '@nevarro/ui';
import {
  useAuth,
  useCancelCandidates,
  useCatalogSubscriptions,
  useNewsletterSubscription,
  useSavings,
  useSubscriptions,
  useSubscriptionSummary,
} from '@nevarro/hooks';
import type { CatalogSubscription } from '@nevarro/api-client';
import { ThemeToggle } from '../components/ThemeToggle';
import { SpendCard } from '../components/cost/SpendCard';
import { CancelCandidatesSection } from '../components/cost/CancelCandidatesSection';
import { UpgradePanel } from '../components/plan/UpgradePanel';
import { isUpgradeRequired } from '../lib/plan';
import { SubscriptionRow } from '../components/cost/SubscriptionRow';
import { UnsubscribeDialog } from '../components/UnsubscribeDialog';
import { quartileOf } from '../lib/cost/format';
import { useDocumentTitle } from '../lib/page-meta';
import { SEARCH_BASE } from '../lib/config';

const PAID_FILTER_KEY = 'paid';
const UNREAD_FILTER_KEY = 'unread';
const CATEGORY_FILTER_KEY = 'cat';

/** Minimal shape the unsubscribe dialog needs — shared by list rows and cancel candidates. */
type ReviewTarget = { senderId: string; senderName: string };

export function SubscriptionsPage() {
  useDocumentTitle('Subscriptions');
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const subsQuery = useSubscriptions();
  const summaryQuery = useSubscriptionSummary();
  const cancelCandidatesQuery = useCancelCandidates();
  const savingsQuery = useSavings();
  const [params, setParams] = useSearchParams();
  const [reviewSender, setReviewSender] = useState<ReviewTarget | null>(null);

  const paidOnly = params.get(PAID_FILTER_KEY) === '1';
  const unreadOnly = params.get(UNREAD_FILTER_KEY) === '1';
  const category = params.get(CATEGORY_FILTER_KEY);

  const data = subsQuery.data;
  const allSubs = useMemo(() => data?.subscriptions ?? [], [data]);

  // Quartile reference set: paid subs with cost-per-read computed.
  const cprPopulation = useMemo(
    () => allSubs.map((s) => s.costPerReadCents).filter((c): c is number => typeof c === 'number'),
    [allSubs],
  );

  const filtered = useMemo(() => {
    return allSubs.filter((s) => {
      if (paidOnly && s.monthlyCostCents === 0) return false;
      if (unreadOnly && s.issuesUnreadLast30Days === 0) return false;
      if (category && s.category !== category) return false;
      return true;
    });
  }, [allSubs, paidOnly, unreadOnly, category]);

  const cancelCandidates = cancelCandidatesQuery.data?.candidates ?? [];
  const summary = summaryQuery.data;
  const savings = savingsQuery.data ?? null;

  if (!user) return null;

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const updateParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value === null) {
      next.delete(key);
    } else {
      next.set(key, value);
    }
    setParams(next, { replace: true });
  };

  const isEmpty = subsQuery.isSuccess && allSubs.length === 0;
  const hasPaid = data && data.paidCount > 0;

  return (
    <main className="mx-auto flex h-full max-w-5xl flex-col gap-6 p-6">
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link
            to="/home?space=money"
            aria-label="Back to Home"
            className="inline-flex items-center gap-1 rounded border border-[color:var(--n-300)] px-2 py-1 text-xs hover:bg-[color:var(--n-100)]"
          >
            <ArrowLeft size={14} /> Home
          </Link>
          <h1 className="text-xl font-semibold">Subscriptions</h1>
        </div>
        <div className="flex items-center gap-2">
          <ThemeToggle />
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1 rounded border border-[color:var(--n-300)] px-2 py-1 text-xs hover:bg-[color:var(--n-100)]"
          >
            Sign out
          </button>
        </div>
      </header>

      {subsQuery.isLoading ? (
        <LoadingState ariaLabel="Loading subscriptions">
          <Skeleton height={120} />
          <Skeleton height={80} className="mt-4" />
          <div className="mt-4 flex flex-col gap-1.5">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} height={48} />
            ))}
          </div>
        </LoadingState>
      ) : subsQuery.error ? (
        <ErrorState
          title="Couldn't load subscriptions."
          description="Reload to try again."
          cta={
            <button
              type="button"
              onClick={() => subsQuery.refetch()}
              className="rounded border border-[color:var(--n-300)] bg-[color:var(--n-50)] px-3 py-1.5 text-sm font-medium text-[color:var(--n-900)] hover:bg-[color:var(--n-100)]"
            >
              Try again
            </button>
          }
        />
      ) : isEmpty ? (
        // No cost-bearing (receiving) subscriptions yet — but the user may still
        // follow newsletters via discovery that haven't sent a first issue. Show
        // those here too, otherwise a fresh subscribe lands nowhere in the UI.
        <>
          <EmptyConnectBilling />
          <FollowingSection activeDomains={[]} />
        </>
      ) : data ? (
        <>
          <SpendCard
            totalMonthlyCostCents={data.totalMonthlyCostCents}
            paidCount={data.paidCount}
            freeCount={data.freeCount}
            history={data.monthlySpendHistory}
            bestValue={summary?.bestValue ?? null}
            worstValue={summary?.worstValue ?? null}
            savings={savings}
          />

          {isUpgradeRequired(cancelCandidatesQuery.error) ? (
            // Free user on a gated server — see the note in StatsAdvanced.
            <UpgradePanel feature="Cancel candidates" />
          ) : hasPaid ? (
            <CancelCandidatesSection candidates={cancelCandidates} onCancel={setReviewSender} />
          ) : null}

          <section
            aria-label="Filters"
            className="flex flex-wrap items-center gap-2 text-xs"
            data-testid="subscriptions-filters"
          >
            <FilterChip
              active={paidOnly}
              onToggle={() => updateParam(PAID_FILTER_KEY, paidOnly ? null : '1')}
              label="Paid only"
            />
            <FilterChip
              active={unreadOnly}
              onToggle={() => updateParam(UNREAD_FILTER_KEY, unreadOnly ? null : '1')}
              label="Unread in last 30d"
            />
            {data.categories.length > 0 ? (
              <label className="flex items-center gap-1.5 rounded-full border border-[color:var(--n-300)] px-2.5 py-1 text-[color:var(--n-700)]">
                <span>Category</span>
                <select
                  value={category ?? ''}
                  onChange={(e) =>
                    updateParam(CATEGORY_FILTER_KEY, e.target.value === '' ? null : e.target.value)
                  }
                  className="bg-transparent text-[color:var(--n-900)] focus:outline-none"
                >
                  <option value="">All</option>
                  {data.categories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <span className="ml-auto text-[color:var(--text-muted)]">
              Showing {filtered.length} of {allSubs.length}
            </span>
          </section>

          <ul
            data-testid="subscription-list"
            className="rounded-lg border border-[color:var(--n-200)] bg-[color:var(--n-50)]"
          >
            {filtered.length === 0 ? (
              <li className="px-4 py-6 text-sm text-[color:var(--text-muted)]">
                No subscriptions match the current filters.
              </li>
            ) : (
              filtered.map((sub) => {
                const cpr = sub.costPerReadCents;
                const quartile = cpr === null ? null : quartileOf(cpr, cprPopulation);
                return (
                  <SubscriptionRow
                    key={sub.id}
                    sub={sub}
                    costPerReadQuartile={quartile}
                    onReview={(s) =>
                      setReviewSender({ senderId: s.senderId, senderName: s.senderName })
                    }
                  />
                );
              })
            )}
          </ul>

          <FollowingSection activeDomains={allSubs.map((s) => s.senderDomain)} />
        </>
      ) : null}

      <UnsubscribeDialog
        open={reviewSender !== null}
        senderId={reviewSender?.senderId ?? null}
        {...(reviewSender ? { senderName: reviewSender.senderName } : {})}
        onUnsubscribe={() => {
          // Cancel-flow recording and the three-tier unsubscribe cascade both
          // happen inside the dialog; the subscriptions query is invalidated
          // via the hooks layer.
        }}
        onClose={() => setReviewSender(null)}
      />
    </main>
  );
}

/**
 * Newsletters the user follows via the "Add new" discovery tab but hasn't
 * received an issue from yet — so they're not in the active (cost-bearing) list.
 * Reads the search service directly; hidden when empty or unavailable.
 */
/** "$15/mo", "$150/yr" — the recorded paid-plan cost for a Following row. */
function formatPlanPrice(cents: number, period?: string | null): string {
  const dollars = cents / 100;
  const amount = Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
  const per = period === 'year' ? 'yr' : period === 'month' ? 'mo' : (period ?? '');
  return per ? `${amount}/${per}` : amount;
}

export function FollowingSection({ activeDomains }: { activeDomains: string[] }) {
  const { data } = useCatalogSubscriptions({ baseUrl: SEARCH_BASE });
  const { unsubscribe } = useNewsletterSubscription({ baseUrl: SEARCH_BASE });

  const active = new Set(activeDomains);
  const following = (data ?? []).filter((s: CatalogSubscription) => !active.has(s.domain));
  if (following.length === 0) return null;

  return (
    <section aria-label="Following" className="mt-6" data-testid="following-section">
      <h2 className="mb-1 text-sm font-semibold text-[color:var(--n-900)]">
        Following{' '}
        <span className="font-normal text-[color:var(--text-muted)]">(not yet receiving)</span>
      </h2>
      <p className="mb-2 text-xs text-[color:var(--text-muted)]">
        Subscribed via discovery. These move to the list above once their first issue arrives.
      </p>
      <ul className="rounded-lg border border-[color:var(--n-200)] bg-[color:var(--n-50)]">
        {following.map((s: CatalogSubscription) => (
          <li
            key={s.id}
            data-testid={`following-${s.id}`}
            className="flex items-center justify-between gap-3 border-b border-[color:var(--n-200)] px-4 py-3 last:border-b-0"
          >
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-[color:var(--n-900)]">{s.name}</p>
              <p className="text-xs text-[color:var(--text-muted)]">
                {s.domain} · {s.category}
                {s.priceCents != null ? ` · ${formatPlanPrice(s.priceCents, s.period)}` : ''}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <a
                href={s.signupUrl}
                target="_blank"
                rel="noreferrer"
                className="text-[11px] text-[color:var(--accent)] hover:underline"
              >
                Open ↗
              </a>
              <button
                type="button"
                onClick={() => unsubscribe.mutate(s.id)}
                disabled={unsubscribe.isPending}
                data-testid={`following-unsubscribe-${s.id}`}
                title="Removes this from your Following list. It does not contact the publisher."
                className="rounded-md border border-[color:var(--danger)] px-2.5 py-1 text-xs font-medium text-[color:var(--danger)] hover:bg-[color:var(--danger)] hover:text-[color:var(--n-50)] disabled:opacity-50"
              >
                Remove
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

interface FilterChipProps {
  active: boolean;
  onToggle: () => void;
  label: string;
}

function FilterChip({ active, onToggle, label }: FilterChipProps) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={active}
      className={`rounded-full border px-2.5 py-1 ${
        active
          ? 'border-[color:var(--accent)] bg-[color:var(--accent)] text-[color:var(--n-50)]'
          : 'border-[color:var(--n-300)] text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]'
      }`}
    >
      {label}
    </button>
  );
}

function EmptyConnectBilling() {
  return (
    <section
      data-testid="subscriptions-empty"
      className="rounded-lg border border-dashed border-[color:var(--n-300)] p-10 text-center"
    >
      <h2 className="text-base font-semibold text-[color:var(--n-900)]">
        Connect billing to see what you spend
      </h2>
      <p className="mt-2 max-w-md mx-auto text-sm text-[color:var(--text-muted)]">
        Nevarro reads your card statements to surface every paid newsletter you forgot about, the
        ones you stopped opening, and what swapping would save.
      </p>
      <button
        type="button"
        disabled
        title="Plaid Link comes next — billing import is on the way"
        className="mt-5 inline-flex items-center gap-2 rounded border border-[color:var(--n-300)] bg-[color:var(--n-100)] px-3 py-1.5 text-sm text-[color:var(--n-700)] disabled:cursor-not-allowed disabled:opacity-70"
      >
        Connect with Plaid
        <span className="text-[10px] uppercase tracking-wide text-[color:var(--text-muted)]">
          soon
        </span>
      </button>
    </section>
  );
}
