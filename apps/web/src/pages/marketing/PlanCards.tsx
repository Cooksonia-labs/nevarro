import { Link } from 'react-router-dom';
import { Numeric } from '@nevarro/ui';
import { useOptionalAuth } from '@nevarro/hooks';
import { MAX_ANNUAL_DISCOUNT_PCT, PLAN_PRICING, annualDiscountPct } from './pricing.data';
import type { PlanCopy, PricingCopy } from './pricing.copy';

/**
 * The plan cards, shared by `/pricing` and the landing page so the two can
 * never drift apart on price, plan name or call to action.
 *
 * Lives here rather than in `@nevarro/ui` because marketing sections in this repo
 * are hand-rolled (see CLAUDE.md) and this one needs the router and the auth
 * context, neither of which `packages/ui` depends on.
 */
export type Cadence = 'monthly' | 'annual';

/**
 * What a card's button does. A plan CTA is a link for a visitor and a checkout
 * mutation for a signed-in user, so it can't be a static route.
 */
export type PlanAction =
  | { kind: 'link'; to: string; label: string }
  | { kind: 'button'; onClick: () => void; label: string; pending?: boolean }
  | { kind: 'current'; label: string };

/**
 * Maps auth state onto the two cards' actions.
 *
 * Uses `useOptionalAuth`, so with no AuthProvider above it (public routes in
 * tests) it degrades to the signed-out treatment rather than throwing.
 */
export function usePlanActions(t: PricingCopy, cadence: Cadence): Record<string, PlanAction> {
  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  // The cadence toggle still drives the displayed price; it no longer selects a
  // billing interval, because nothing bills.
  void cadence;

  // No payment provider is wired up during the beta, so neither card can lead
  // anywhere transactional. A visitor gets a signup link; a signed-in user is
  // told which tier they are on. Anything else would be a button whose only
  // possible outcome is a failure the user reads as a broken payment.
  if (!user) {
    // Both cards get the *free* card's CTA label on purpose. The Pro label is a
    // trial offer ("Try Pro free for 14 days") and there is nothing to trial —
    // no checkout, no billing. Promising one on a page whose own notice says
    // everything is free today is the kind of copy that reads as a bait.
    const signup = { kind: 'link' as const, to: '/signup', label: t.plans[0]?.ctaLabel ?? '' };
    return { free: signup, paid: signup };
  }

  return user.plan === 'FREE'
    ? {
        free: { kind: 'current', label: t.ctaCurrent },
        paid: { kind: 'current', label: t.columns.paid },
      }
    : {
        free: { kind: 'current', label: t.columns.free },
        paid: { kind: 'current', label: t.ctaCurrent },
      };
}

// `mt-auto` pins the CTA to the bottom of the card. Without it the buttons sit
// at different heights, because only the Pro card carries a "billed yearly"
// line under its price.
const CTA_BASE =
  'mt-auto inline-flex items-center justify-center rounded-lg px-4 py-2.5 text-sm font-medium transition-opacity';
const CTA_PRIMARY = 'bg-[color:var(--accent)] text-[color:var(--n-50)] hover:opacity-95';
const CTA_SECONDARY =
  'border border-[color:var(--n-300)] text-[color:var(--n-900)] hover:bg-[color:var(--n-100)]';

function PlanCta({ action, featured }: { action: PlanAction; featured: boolean }) {
  const className = `${CTA_BASE} ${featured ? CTA_PRIMARY : CTA_SECONDARY}`;
  if (action.kind === 'link') {
    return (
      <Link to={action.to} className={className}>
        {action.label}
      </Link>
    );
  }
  if (action.kind === 'button') {
    return (
      <button
        type="button"
        onClick={action.onClick}
        disabled={action.pending}
        className={`${className} disabled:opacity-70`}
      >
        {action.label}
      </button>
    );
  }
  // Inert: the plan you're already on. Not a button — there's nothing to press.
  return (
    <p className="mt-auto inline-flex items-center justify-center rounded-lg border border-dashed border-[color:var(--n-300)] px-4 py-2.5 text-sm text-[color:var(--text-muted)]">
      {action.label}
    </p>
  );
}

export function PlanCard({
  plan,
  cadence,
  t,
  action,
  headingLevel = 2,
}: {
  plan: PlanCopy;
  cadence: Cadence;
  t: PricingCopy;
  action: PlanAction;
  /**
   * `/pricing` renders these under an `h1`, the landing under the section's
   * `h2`. Getting this wrong trips axe's heading-order rule and fails the a11y
   * gate on `/`.
   */
  headingLevel?: 2 | 3;
}) {
  const pricing = PLAN_PRICING[plan.id];
  const price = cadence === 'annual' ? pricing.annual : pricing.monthly;
  const featured = Boolean(pricing.featured);
  const Heading = headingLevel === 3 ? 'h3' : 'h2';
  return (
    <article
      data-plan={plan.id}
      className={
        'flex flex-col gap-4 rounded-2xl border p-6 ' +
        (featured
          ? 'border-[color:var(--accent)] bg-[color:var(--n-50)] shadow-[0_20px_40px_-15px_rgba(0,0,0,0.18)]'
          : 'border-[color:var(--n-200)] bg-[color:var(--n-50)]')
      }
    >
      <header className="flex items-baseline justify-between gap-2">
        <Heading className="text-base font-semibold text-[color:var(--n-900)]">{plan.name}</Heading>
        {featured ? (
          <span className="rounded bg-[color:var(--accent)] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[color:var(--n-50)]">
            {t.mostPicked}
          </span>
        ) : null}
      </header>
      <p className="text-sm text-[color:var(--text-muted)]">{plan.tagline}</p>
      <div>
        <Numeric
          as="div"
          variant="mono"
          className="text-4xl font-semibold leading-none tracking-tight text-[color:var(--n-900)]"
        >
          {t.price(price)}
          <span className="ml-1 text-sm font-normal text-[color:var(--text-muted)]">
            {t.perMonth}
          </span>
        </Numeric>
        {cadence === 'annual' && price > 0 ? (
          <p className="mt-1 text-xs text-[color:var(--text-muted)]">
            {t.billedYearly(price * 12, annualDiscountPct(pricing))}
          </p>
        ) : null}
      </div>
      <PlanCta action={action} featured={featured} />
    </article>
  );
}

function CadenceButton({
  active,
  onClick,
  label,
  badge,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  badge?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={
        'rounded-full px-3 py-1 ' +
        (active
          ? 'bg-[color:var(--accent)] font-medium text-[color:var(--n-50)]'
          : 'text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]')
      }
    >
      {label}
      {badge ? (
        <span
          className={
            'ml-1.5 rounded px-1 py-0.5 text-[10px] ' +
            (active
              ? 'bg-[color:var(--n-50)]/20'
              : 'bg-[color:var(--success)]/15 text-[color:var(--success)]')
          }
        >
          {badge}
        </span>
      ) : null}
    </button>
  );
}

export function CadenceToggle({
  cadence,
  onChange,
  t,
}: {
  cadence: Cadence;
  onChange: (c: Cadence) => void;
  t: PricingCopy;
}) {
  return (
    <div className="inline-flex items-center rounded-full border border-[color:var(--n-300)] bg-[color:var(--n-50)] p-0.5 text-xs">
      <CadenceButton
        active={cadence === 'monthly'}
        onClick={() => onChange('monthly')}
        label={t.monthly}
      />
      <CadenceButton
        active={cadence === 'annual'}
        onClick={() => onChange('annual')}
        label={t.annual}
        badge={t.annualBadge(MAX_ANNUAL_DISCOUNT_PCT)}
      />
    </div>
  );
}

/** The two-card grid. Capped so two cards don't stretch across a wide container. */
export function PlanCards({
  cadence,
  t,
  headingLevel = 2,
}: {
  cadence: Cadence;
  t: PricingCopy;
  headingLevel?: 2 | 3;
}) {
  const actions = usePlanActions(t, cadence);
  return (
    <div className="mx-auto grid max-w-3xl grid-cols-1 gap-4 sm:grid-cols-2">
      {t.plans.map((p) => (
        <PlanCard
          key={p.id}
          plan={p}
          cadence={cadence}
          t={t}
          headingLevel={headingLevel}
          action={actions[p.id] ?? { kind: 'link', to: '/signup', label: p.ctaLabel }}
        />
      ))}
    </div>
  );
}
