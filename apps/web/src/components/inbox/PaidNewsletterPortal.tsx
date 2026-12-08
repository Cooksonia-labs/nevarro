import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { NewsletterPlan } from '@nevarro/api-client';
import type { DiscoverItem } from '../../lib/discover/merge';

/** "$15/mo", "$150/yr", "$9.99/mo". */
export function priceLabel(plan: NewsletterPlan): string {
  const dollars = plan.priceCents / 100;
  const amount = Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
  const per = plan.period === 'year' ? 'yr' : plan.period === 'month' ? 'mo' : plan.period;
  return `${amount}/${per}`;
}

export interface PaidNewsletterPortalProps {
  /** A paid catalog newsletter (has `paid` + `plans`). */
  item: DiscoverItem;
  pending: boolean;
  /** Record the subscription at the chosen plan's price (the cost tracker). */
  onConfirm: (plan: NewsletterPlan) => void;
  onClose: () => void;
}

/**
 * Payment portal for paid newsletters. Nevarro never charges — it shows the plan
 * options and hands off to the provider's own checkout, and optionally records
 * the chosen price so it lands in the cost tracker. Opened when a user clicks Add
 * on a paid newsletter.
 */
export function PaidNewsletterPortal({
  item,
  pending,
  onConfirm,
  onClose,
}: PaidNewsletterPortalProps) {
  const [selected, setSelected] = useState(0);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const plan = item.plans[selected] ?? item.plans[0];

  /**
   * Has this reader been sent to the publisher yet?
   *
   * The two actions used to be unordered and unlinked: "Continue to pay" opened
   * a tab and recorded nothing, while "Add to my subscriptions ($15/yr)" wrote a
   * priced subscription with no evidence of payment. So a reader could record a
   * paid subscription without ever paying, and one who *did* pay left no trace —
   * the two halves of the same intention, neither aware of the other.
   *
   * They are now one sequence: pick a plan, pay on their site, tell us. Local
   * state and not persisted, because it is a claim about this modal's session,
   * not a fact about the subscription.
   */
  const [handedOff, setHandedOff] = useState(false);

  const handleContinue = () => {
    const url = plan?.url || item.signupUrl;
    window.open(url, '_blank', 'noopener,noreferrer');
    setHandedOff(true);
  };

  // Render at the document root, not inside the discovery overlay. That overlay
  // uses `material-strong` (backdrop-filter), which makes it the containing block
  // + stacking context for any nested `position: fixed` element — so a portal
  // rendered inline would be trapped/mis-stacked behind it and look like nothing
  // happened on click. Portaling to <body> + z-50 keeps it a true top-level modal.
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="paid-portal-title"
      data-testid="paid-portal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="material-strong w-full max-w-md rounded-2xl border border-[color:var(--material-border)] p-6 shadow-xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="paid-portal-title"
              className="text-base font-semibold text-[color:var(--n-900)]"
            >
              Subscribe to {item.name}
            </h2>
            <p className="mt-1 text-xs text-[color:var(--text-muted)]">
              Paid newsletter. Nevarro doesn’t charge you — pick a plan and finish on {item.domain}.
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded px-2 py-1 text-sm text-[color:var(--text-muted)] hover:bg-[color:var(--n-100)]"
          >
            ×
          </button>
        </div>

        <fieldset className="mt-4">
          <legend className="sr-only">Choose a plan</legend>
          <ul className="space-y-2">
            {item.plans.map((p, i) => (
              <li key={`${p.label}-${i}`}>
                <label
                  className={`flex cursor-pointer items-center justify-between gap-3 rounded-lg border p-3 text-sm ${
                    i === selected
                      ? 'border-[color:var(--accent)] bg-[color:var(--n-50)]'
                      : 'border-[color:var(--n-200)]'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="paid-plan"
                      checked={i === selected}
                      onChange={() => setSelected(i)}
                      data-testid={`paid-plan-${i}`}
                      className="accent-[color:var(--accent)]"
                    />
                    <span className="font-medium text-[color:var(--n-900)]">{p.label}</span>
                  </span>
                  <span className="font-semibold text-[color:var(--n-900)]">{priceLabel(p)}</span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>

        {handedOff ? (
          <p className="mt-4 text-sm text-[color:var(--n-700)]" data-testid="paid-handed-off">
            Finish on {item.domain}, then come back and tell us — we’ll track the cost and route
            every edition to your inbox.
          </p>
        ) : null}

        <div className="mt-5 flex flex-col gap-2">
          {handedOff ? (
            <button
              type="button"
              onClick={() => plan && onConfirm(plan)}
              disabled={pending || !plan}
              data-testid="paid-confirm"
              className="rounded-md bg-[color:var(--accent)] px-3 py-2 text-sm font-medium text-[color:var(--n-50)] hover:opacity-90 disabled:opacity-50"
            >
              I’ve subscribed{plan ? ` (${priceLabel(plan)})` : ''}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleContinue}
              data-testid="paid-continue"
              className="rounded-md bg-[color:var(--accent)] px-3 py-2 text-sm font-medium text-[color:var(--n-50)] hover:opacity-90"
            >
              Continue to pay on {item.domain} ↗
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            data-testid="paid-not-now"
            className="rounded-md px-3 py-2 text-sm text-[color:var(--text-muted)] hover:bg-[color:var(--n-100)]"
          >
            {handedOff ? 'Not yet' : 'Not now'}
          </button>
          {/*
            The escape hatch, and deliberately the quietest thing here.

            Someone who already pays for this publication must be able to record
            it without pretending to buy it again — refusing that would be a new
            dead end in the name of closing an old one. What it must not do is
            look like the way to subscribe: the old label ("Add to my
            subscriptions ($15/yr)") read as the primary action and sat directly
            beneath the price, which is what let a reader record a paid
            subscription they had never bought.
          */}
          {!handedOff ? (
            <button
              type="button"
              onClick={() => plan && onConfirm(plan)}
              disabled={pending || !plan}
              data-testid="paid-already-subscribed"
              className="rounded-md px-3 py-2 text-xs text-[color:var(--text-muted)] underline underline-offset-2 hover:text-[color:var(--n-900)] disabled:opacity-50"
            >
              I already subscribe to this
            </button>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
