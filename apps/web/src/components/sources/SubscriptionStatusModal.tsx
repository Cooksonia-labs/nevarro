import { useEffect, useRef } from 'react';
import { HomeIcons, Spinner } from '@nevarro/ui';
import type { SourceSubscriptionStatus } from '@nevarro/api-client';
import { NewsletterLogo } from '../inbox/NewsletterLogo';
import { DeliveryAddressField } from './DeliveryAddressField';
import {
  deliverySourceCopy,
  feedThinness,
  FEED_THINNESS_COPY,
} from '../../lib/cost/delivery-source';

export interface SubscriptionStatusModalProps {
  open: boolean;
  onClose: () => void;
  /** Null while the first subscribe request is still in flight. */
  status: SourceSubscriptionStatus | null;
  /** Fallback identity so the modal has a name to show before the response lands. */
  sourceName: string;
  domain: string;
  /** "Continue" — opens the publisher's signup page and records the handoff. */
  onContinue: () => void;
  /** "Try again" on a failed setup. */
  onRetry: () => void;
  retrying?: boolean;
}

/**
 * What happened when you hit Subscribe.
 *
 * The honest state here is `VERIFICATION_REQUIRED`: plenty of publishers put a
 * CAPTCHA or a double opt-in in front of signup, and Nevarro does not try to
 * defeat either. Instead it says so and hands over a link — which is a better
 * experience than a green check that quietly never delivers.
 *
 * Follows the house dialog pattern (`components/stacks/AddToStackDialog.tsx`):
 * `{open,onClose}` props, early-return null, Escape + backdrop close, no portal
 * (it opens from a card in normal flow). One deliberate improvement on that
 * template — focus moves into the dialog on open and is restored on close.
 */
export function SubscriptionStatusModal({
  open,
  onClose,
  status,
  sourceName,
  domain,
  onContinue,
  onRetry,
  retrying = false,
}: SubscriptionStatusModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const returnFocusTo = useRef<Element | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return undefined;
    // Remember where focus came from so closing returns it to the Subscribe
    // button rather than dumping the user at the top of the document.
    returnFocusTo.current = document.activeElement;
    panelRef.current?.focus();
    return () => {
      if (returnFocusTo.current instanceof HTMLElement) returnFocusTo.current.focus();
    };
  }, [open]);

  if (!open) return null;

  const state = status?.provisionState ?? 'PENDING';
  const handoff = handoffKind(status?.serviceState ?? 'NEEDS_RECIPE');
  /**
   * Why the reader is being asked to do something — and it hangs off
   * VERIFICATION_REQUIRED, because that is where the interesting cases land.
   *
   * `decideProvisioning` runs feed → paid → provider → signupUrl → FAILED, and
   * rule 4 is a bare `if (input.signupUrl)`. So **anything we have a page for
   * resolves to VERIFICATION_REQUIRED**, paid publications included (rule 2).
   * FAILED is only reached with no feed *and* no signup URL, which also makes
   * `serviceState` NEEDS_RECIPE — so on FAILED `handoff` is always `gap`.
   *
   * This was originally keyed off FAILED, where the paid and human wordings
   * could never render and a paying reader still read "One quick step at the
   * publisher". The tests passed on a `FAILED` + `ASSISTED_PAID` fixture that
   * the server cannot emit — while `tests/services/provisioning-policy.test.ts`
   * already pinned the real answer. If that test's expected `state` ever
   * changes, the wording here has to move with it.
   */
  const title =
    state === 'VERIFICATION_REQUIRED'
      ? HANDOFF_TITLE[handoff]
      : state === 'FAILED'
        ? FAILED_TITLE[handoff]
        : TITLES[state];
  const { detail: deliveryDetail } = deliverySourceCopy(
    status?.deliverySource ?? 'UNKNOWN',
    status?.deliverySourceInferred ?? false,
  );
  // Off `deliverableIssues` (what this reader can open), never `issuesSeeded`
  // (what this call happened to insert) — the second is 0 for every subscriber
  // after the first, and reading it as emptiness is what made this modal
  // contradict its own headline.
  const thinness = feedThinness(
    status?.deliverySource ?? 'UNKNOWN',
    status?.deliverableIssues ?? 0,
    status?.feedDeliversExcerpts ?? null,
  );
  const readableCount = status?.deliverableIssues ?? 0;

  // The reader's own address for this publication, and the two moments worth
  // offering it:
  //
  //   VERIFICATION_REQUIRED — they are about to fill in the publisher's signup
  //     form. Without this the handoff is "go and subscribe" with nothing to
  //     type, so they use their personal inbox and the edition never arrives
  //     here. This is the case the whole field exists for.
  //   ACTIVE + RSS — the subscription works, but through a feed the publisher
  //     has never heard of. Moving to real delivery is an upgrade, and the
  //     address is what makes the existing "Subscribe directly" link actionable.
  //
  // Not offered on ACTIVE + PUBLISHER (already delivering), FAILED (nothing to
  // sign up to), or CANCELLED (the server withholds it — the reader just said
  // stop, and handing back a signup address contradicts that).
  const address = status?.ingestAddress ?? null;
  // FAILED now shows the address too. Automation not finishing a signup is not
  // the same as a reader being unable to: the publisher's form is right there
  // and their alias is what makes it work. Withholding it here was the only
  // place in this modal that produced a genuine dead end.
  const showAddress =
    address !== null &&
    (state === 'VERIFICATION_REQUIRED' ||
      state === 'FAILED' ||
      (state === 'ACTIVE' && status?.deliverySource === 'RSS'));
  /** Where the reader finishes it themselves, on either assisted state. */
  const handoffUrl = status?.verificationUrl ?? status?.publisherSignupUrl ?? null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="subscription-status-title"
      data-testid="subscription-status-modal"
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="material-strong flex w-full max-w-md flex-col rounded-2xl border border-[color:var(--material-border)] p-6 shadow-xl outline-none"
      >
        <div className="flex items-center gap-3">
          <NewsletterLogo domain={domain} name={sourceName} size={36} />
          <div className="min-w-0">
            <h2
              id="subscription-status-title"
              className="truncate text-base font-semibold text-[color:var(--n-900)]"
            >
              {title}
            </h2>
            <p className="truncate text-sm text-[color:var(--text-muted)]">
              {status?.sourceName ?? sourceName}
            </p>
          </div>
        </div>

        <div
          className="mt-5 flex items-start gap-3"
          data-testid={`subscription-state-${state}`}
          data-handoff={
            state === 'VERIFICATION_REQUIRED' || state === 'FAILED' ? handoff : undefined
          }
        >
          <StateGlyph state={state} handoff={handoff} />
          <p className="text-sm leading-relaxed text-[color:var(--n-700)]">
            {status?.detail ??
              (state === 'VERIFICATION_REQUIRED' ? HANDOFF_DETAIL[handoff] : DEFAULT_DETAIL[state])}
          </p>
        </div>

        {state === 'ACTIVE' && readableCount > 0 && (
          <p className="mt-3 text-sm text-[color:var(--text-muted)]">
            {readableCount} recent {readableCount === 1 ? 'edition is' : 'editions are'} already in
            your inbox.
          </p>
        )}

        {/*
          Which kind of subscribed. "You're subscribed" is true of both an
          RSS-fed row and a publisher-confirmed one, and until now the modal
          said the same thing for each — so a reader could not tell whether the
          publisher had ever heard of them.
        */}
        {state === 'ACTIVE' && deliveryDetail ? (
          <p
            className="mt-3 text-sm text-[color:var(--text-muted)]"
            data-testid="delivery-source-detail"
            data-source={status?.deliverySource}
          >
            {deliveryDetail}
            {status?.deliverySourceInferred ? ' (Assumed — recorded before we tracked this.)' : ''}
          </p>
        ) : null}

        {/*
          Conditional, not boilerplate. A "your feed may be an excerpt" warning
          on every RSS row would be false for Substack and Ghost, whose feeds are
          full text — and a warning that is usually wrong stops being read. Which
          of the two notes applies is decided by `feedThinness`, off numbers the
          server measured.
        */}
        {state === 'ACTIVE' && thinness ? (
          <p
            className="mt-2 text-sm text-[color:var(--text-muted)]"
            data-testid="thin-feed-note"
            data-thinness={thinness}
          >
            {FEED_THINNESS_COPY[thinness]}
          </p>
        ) : null}

        {showAddress ? (
          <DeliveryAddressField
            address={address}
            instruction={
              state === 'VERIFICATION_REQUIRED' || state === 'FAILED'
                ? 'Use this address when you sign up — editions sent to it arrive in Nevarro.'
                : 'Signing up with this address gets you the publisher’s full edition, delivered here.'
            }
          />
        ) : null}

        <div className="mt-6 flex flex-wrap justify-end gap-2">
          {state === 'VERIFICATION_REQUIRED' && (
            <>
              <button
                type="button"
                onClick={onClose}
                data-testid="subscription-status-later"
                className="rounded-xl px-3.5 py-2.5 text-sm font-semibold text-[color:var(--n-700)] transition-colors hover:text-[color:var(--n-900)]"
              >
                I’ll do it later
              </button>
              <button
                type="button"
                onClick={onContinue}
                data-testid="subscription-status-continue"
                className="rounded-xl bg-[color:var(--accent)] px-3.5 py-2.5 text-sm font-semibold text-[color:var(--n-50)] transition-opacity hover:opacity-90"
              >
                Continue
              </button>
            </>
          )}

          {state === 'FAILED' && (
            <>
              {/*
                Always offered here, and that is correct rather than careless.
                FAILED means we found no feed and no signup page, so retry is
                genuinely the only thing left to try. A paid publication never
                reaches this branch — `decideProvisioning` returns
                VERIFICATION_REQUIRED for it — so there is no paywall form for a
                retry to submit. A `handoff !== 'paid'` guard here would be dead
                code dressed as a safeguard.
              */}
              <button
                type="button"
                onClick={onRetry}
                disabled={retrying}
                data-testid="subscription-status-retry"
                className="inline-flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-sm font-semibold text-[color:var(--n-700)] transition-colors hover:text-[color:var(--n-900)] disabled:opacity-60"
              >
                {retrying && <Spinner />}
                Try again
              </button>
              {/*
                The primary action, because it is the one that works. Retry is
                demoted to secondary: it re-runs the automation that just did
                not finish, which is the less likely of the two to succeed.
              */}
              {handoffUrl ? (
                <button
                  type="button"
                  onClick={onContinue}
                  data-testid="subscription-status-finish-yourself"
                  className="rounded-xl bg-[color:var(--accent)] px-3.5 py-2.5 text-sm font-semibold text-[color:var(--n-50)] transition-opacity hover:opacity-90"
                >
                  Open the signup page
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-xl px-3.5 py-2.5 text-sm font-semibold text-[color:var(--n-700)] transition-colors hover:text-[color:var(--n-900)]"
                >
                  Close
                </button>
              )}
            </>
          )}

          {/*
            A secondary offer, never the primary button. The subscription works
            — this is "there is a better channel", not "you must do something",
            which is what `verificationUrl` and Continue are for. Only present
            for ACTIVE + RSS; the server withholds the URL otherwise.
          */}
          {state === 'ACTIVE' && status?.publisherSignupUrl ? (
            <a
              href={status.publisherSignupUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="subscription-status-subscribe-directly"
              className="rounded-xl px-3.5 py-2.5 text-sm font-semibold text-[color:var(--n-700)] transition-colors hover:text-[color:var(--n-900)]"
            >
              Subscribe directly →
            </a>
          ) : null}

          {(state === 'ACTIVE' || state === 'CANCELLED') && (
            <button
              type="button"
              onClick={onClose}
              data-testid="subscription-status-done"
              className="rounded-xl bg-[color:var(--accent)] px-3.5 py-2.5 text-sm font-semibold text-[color:var(--n-50)] transition-opacity hover:opacity-90"
            >
              Done
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

const TITLES: Record<SourceSubscriptionStatus['provisionState'], string> = {
  PENDING: 'Setting up your subscription',
  VERIFICATION_REQUIRED: 'One quick step at the publisher',
  ACTIVE: 'You’re subscribed',
  FAILED: 'This one needs you to tick a box',
  CANCELLED: 'Unsubscribed',
};

/**
 * Three genuinely different reasons a reader is being asked to finish
 * something, which `provisionState` cannot tell apart on its own.
 *
 * - `paid` — the publication charges. Nothing failed and nothing is broken;
 *   only the reader can authorise a payment, and Nevarro never touches one.
 * - `human` — the publisher asks for a person (a CAPTCHA, a confirmation
 *   click). Also not a failure: it is a request we answer by providing one.
 * - `gap` — our automation genuinely could not finish it. The only one of the
 *   three that is a shortfall on our side, and the only one that says so.
 *
 * Every one of them still ends with the reader able to complete it, which is
 * why none of these is a dead end.
 */
type HandoffKind = 'paid' | 'human' | 'gap';

function handoffKind(serviceState: SourceSubscriptionStatus['serviceState']): HandoffKind {
  if (serviceState === 'ASSISTED_PAID') return 'paid';
  // MANUAL is legacy ASSISTED; both mean a person finishes it.
  if (serviceState === 'ASSISTED' || serviceState === 'MANUAL') return 'human';
  return 'gap';
}

/**
 * VERIFICATION_REQUIRED — where every publication we have a page for lands,
 * paid ones included.
 *
 * A paywalled $39.99/mo publication and a CAPTCHA-gated free one both read
 * "One quick step at the publisher", which is wrong for the first in the way
 * that matters: it hides that money is involved until the reader is already at
 * the publisher's checkout.
 */
const HANDOFF_TITLE: Record<HandoffKind, string> = {
  paid: 'This one you pay for directly',
  human: 'One quick step at the publisher',
  // Reached only if the route was never derived; the neutral wording is right,
  // because we do not know what the publisher will ask for.
  gap: 'One quick step at the publisher',
};

/**
 * FAILED means no feed **and** no signup URL — `decideProvisioning` returns
 * VERIFICATION_REQUIRED for anything with a page. So `serviceState` is
 * NEEDS_RECIPE here and `handoff` is always `gap`; the other two keys exist so
 * the lookup is total, not because they can render.
 */
const FAILED_TITLE: Record<HandoffKind, string> = {
  paid: 'We couldn’t finish this one',
  human: 'We couldn’t finish this one',
  gap: 'We couldn’t finish this one',
};

const DEFAULT_DETAIL: Record<SourceSubscriptionStatus['provisionState'], string> = {
  PENDING: 'Finding this publisher’s feed and setting up delivery…',
  VERIFICATION_REQUIRED:
    'This publisher asks a person to confirm. We’ll open their page with your address ready — paste it in, submit, and we take it from there. About ten seconds, once.',
  ACTIVE: 'New editions will arrive in your inbox as they publish.',
  FAILED:
    'We couldn’t finish this one automatically — usually a CAPTCHA or a form that needs a real click. Your address is below: open their signup page, paste it in, and every edition lands here.',
  CANCELLED: 'You won’t receive further editions from this publisher.',
};

/**
 * Used only when the server sent no per-row `detail` — its copy is better where
 * it exists, because it can name the actual price. In practice the server always
 * sends one on VERIFICATION_REQUIRED, so these are the floor rather than the
 * usual text.
 */
const HANDOFF_DETAIL: Record<HandoffKind, string> = {
  paid: 'This publisher charges for their newsletter, and we never take payment on their behalf. Subscribe on their site with the address below and every edition lands here — you pay them directly, and we do the rest.',
  human: DEFAULT_DETAIL.VERIFICATION_REQUIRED,
  gap: DEFAULT_DETAIL.VERIFICATION_REQUIRED,
};

/**
 * Status colour is carried by a **dot**, not by tinting the text.
 * `--danger` / `--accent` as text on the `--n-100` card fill misses AA (see
 * `packages/ui/src/contrast.ts`), and a dot is non-text so it's exempt — the
 * same remedy the feedback section already uses.
 */
function StateGlyph({
  state,
  handoff,
}: {
  state: SourceSubscriptionStatus['provisionState'];
  handoff: HandoffKind;
}) {
  if (state === 'PENDING') {
    return (
      <span className="mt-0.5 shrink-0" aria-hidden="true">
        <Spinner />
      </span>
    );
  }
  if (state === 'ACTIVE') {
    return (
      <span className="mt-0.5 shrink-0 text-[color:var(--success)]" aria-hidden="true">
        <HomeIcons.Check size={18} strokeWidth={2.25} />
      </span>
    );
  }
  // Red only where something is actually wrong. A paid publication and a
  // publisher asking for a human are both working as intended — painting them
  // as errors trains the reader to read a normal step as a broken one. `gap` is
  // the one case that is ours to answer for, and it keeps the red dot.
  const tone = state === 'FAILED' && handoff === 'gap' ? 'var(--danger)' : 'var(--spend)';
  return (
    <span
      aria-hidden="true"
      data-testid="state-dot"
      // Named, not just coloured. The colour is the whole signal here and it is
      // carried in an inline style on an aria-hidden element, so without this
      // a test can assert every word on the screen and still miss a paid
      // publication being painted as an error.
      data-tone={tone === 'var(--danger)' ? 'danger' : 'neutral'}
      className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
      style={{ backgroundColor: tone }}
    />
  );
}
