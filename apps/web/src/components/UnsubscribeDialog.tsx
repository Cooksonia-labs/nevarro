import { useEffect, useRef } from 'react';
import {
  useAlternatives,
  useFinishUnsubscribeWithBrowser,
  useRecordAlternativeOutcome,
  useSubscriptions,
  useSwapAlternative,
  useUnsubscribeSubscription,
} from '@nevarro/hooks';
import type { AlternativeSender, UnsubscribeCascadeResponse } from '@nevarro/api-client';
import { HomeIcons, LoadingState, Skeleton, Spinner } from '@nevarro/ui';

export interface UnsubscribeDialogProps {
  open: boolean;
  senderId: string | null;
  // Allow an explicit `undefined` (the parent passes `unsubTarget?.senderName`,
  // which is `string | undefined`); the body already falls back when absent.
  senderName?: string | undefined;
  onUnsubscribe: () => void;
  onClose: () => void;
}

function formatCost(cents: number | null): string {
  if (cents === null) return 'Unknown';
  if (cents === 0) return 'Free';
  const dollars = cents / 100;
  return `$${dollars.toFixed(2)}/mo`;
}

function formatReadTime(seconds: number | null): string | null {
  if (seconds === null) return null;
  if (seconds < 60) return `${seconds}s read`;
  return `${Math.round(seconds / 60)}m read`;
}

/**
 * Two facts, deliberately never merged into one sentence: whether we stopped
 * showing it (always yes, the cascade parks the subscription at PAUSED) and
 * whether the publisher accepted (only `UNSUBSCRIBED`). Earlier copy promised
 * "new issues will be archived automatically" on states where nothing archived
 * them, and pointed at "the link below" on `MANUAL_REQUIRED`, where there is
 * usually no link — RSS-sourced subscriptions carry no List-Unsubscribe header
 * to offer.
 */
function statusCopy(
  result: UnsubscribeCascadeResponse,
  hasLink: boolean,
): { title: string; detail: string } {
  switch (result.unsubState) {
    case 'UNSUBSCRIBED':
      return {
        title: 'Unsubscribed',
        detail: 'The sender accepted the unsubscribe. No new issues from here.',
      };
    case 'EMAIL_SENT':
      return {
        title: 'Stopped here — unsubscribe email sent',
        detail:
          "You won't see new issues from this sender. We've emailed them to unsubscribe too; that can take a day or two to take effect.",
      };
    case 'PENDING':
    case 'BROWSER_ATTEMPTED':
      return {
        title: 'Stopped here — still finishing with the sender',
        detail:
          "You won't see new issues from this sender. We're still working on cancelling at their end in the background.",
      };
    case 'MANUAL_REQUIRED':
      return {
        title: 'Stopped here — but we couldn’t tell the sender',
        detail: hasLink
          ? "You won't see new issues from this sender. They don't offer a way for us to unsubscribe on your behalf, so finish on their site if they have your address."
          : "You won't see new issues from this sender. They don't offer a way for us to unsubscribe on your behalf — if they have your address, you'll need to unsubscribe on their site.",
      };
    default:
      return {
        title: 'Stopped here',
        detail: "You won't see new issues from this sender.",
      };
  }
}

export function UnsubscribeDialog({
  open,
  senderId,
  senderName,
  onUnsubscribe,
  onClose,
}: UnsubscribeDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const enabledSenderId = open ? senderId : null;
  const { data, isLoading } = useAlternatives(enabledSenderId);
  const subsQuery = useSubscriptions({ enabled: open });
  const swap = useSwapAlternative();
  const recordOutcome = useRecordAlternativeOutcome();
  const cascade = useUnsubscribeSubscription();
  const finishWithBrowser = useFinishUnsubscribeWithBrowser();
  const resetCascade = cascade.reset;

  useEffect(() => {
    if (open) dialogRef.current?.focus();
    else resetCascade();
  }, [open, resetCascade]);

  if (!open || !senderId) return null;

  const alternatives = data?.alternatives ?? [];
  // The whole premise of this interstitial is offering somewhere else to go.
  // When the lookup has finished and found nothing, keeping the "try one of
  // these instead?" framing makes the dialog contradict itself in the very next
  // line, and turns a plain confirm into a retention prompt that offers
  // nothing. Fall back to asking the question directly.
  const offersAlternatives = isLoading || alternatives.length > 0;
  const fromName = senderName ?? data?.fromSender.fromName ?? 'this newsletter';
  const subscription = subsQuery.data?.subscriptions.find((s) => s.senderId === senderId);
  // Once the cascade has been fired the dialog becomes a status surface;
  // dismissing it must not record a DISMISSED cancel-flow outcome.
  const showStatus = cascade.isPending || cascade.isSuccess || cascade.isError;

  function handleDismiss() {
    if (showStatus) {
      onClose();
      return;
    }
    if (senderId) {
      recordOutcome.mutate({ fromSenderId: senderId, outcome: 'DISMISSED' });
    }
    onClose();
  }

  function handleUnsubOnly() {
    if (!senderId) return;
    recordOutcome.mutate({ fromSenderId: senderId, outcome: 'UNSUBSCRIBED' });
    onUnsubscribe();
    if (subscription) {
      // Fire the real three-tier cascade and keep the dialog open to show
      // what happened (RFC 8058 -> mailto -> headless browser).
      cascade.mutate(subscription.id);
    } else {
      onClose();
    }
  }

  function handleSwap(alt: AlternativeSender) {
    if (!senderId) return;
    swap.mutate({ fromSenderId: senderId, toSenderId: alt.id }, { onSuccess: onClose });
  }

  function renderStatus() {
    if (cascade.isPending) {
      return (
        <div
          className="flex items-center gap-2 text-sm text-neutral-600"
          data-testid="unsubscribe-status-pending"
        >
          <Spinner announce />
          <span>Unsubscribing from {fromName}…</span>
        </div>
      );
    }
    if (cascade.isError) {
      return (
        <div role="alert" data-testid="unsubscribe-status-error">
          <p className="text-sm font-medium text-[color:var(--danger)]">
            Something went wrong while unsubscribing.
          </p>
          <p className="mt-1 text-sm text-neutral-600">
            Your request didn't go through — please try again in a moment.
          </p>
        </div>
      );
    }
    if (!cascade.data) return null;
    // `listUnsubscribeHttp` only exists once an email from this sender has been
    // parsed, so on MANUAL_REQUIRED it is usually null and the old "use the link
    // below" copy pointed at nothing. Fall back to the sender's own site, which
    // is where their unsubscribe form lives anyway.
    const unsubUrl =
      cascade.data.unsubState === 'MANUAL_REQUIRED' ? cascade.data.listUnsubscribeHttp : null;
    const senderSite = subscription?.senderDomain ? `https://${subscription.senderDomain}` : null;
    const manualUrl =
      cascade.data.unsubState === 'MANUAL_REQUIRED' ? (unsubUrl ?? senderSite) : null;
    const copy = statusCopy(cascade.data, unsubUrl !== null);
    return (
      <div role="status" data-testid="unsubscribe-status-result">
        <p
          className={`flex items-center gap-1.5 text-sm font-medium ${
            cascade.data.unsubState === 'UNSUBSCRIBED' ? 'text-[color:var(--success)]' : ''
          }`}
        >
          {cascade.data.unsubState === 'UNSUBSCRIBED' ? (
            <HomeIcons.Check size={15} aria-hidden="true" />
          ) : null}
          {copy.title}
        </p>
        <p className="mt-1 text-sm text-neutral-600">{copy.detail}</p>
        {manualUrl ? (
          <a
            href={manualUrl}
            target="_blank"
            rel="noreferrer"
            data-testid="unsubscribe-manual-link"
            className="mt-3 inline-block rounded bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-100"
          >
            {unsubUrl ? 'Visit unsubscribe page' : `Open ${subscription?.senderDomain ?? 'sender'}`}
          </a>
        ) : null}
        {/*
          The one door to tier 3.

          Nevarro used to do this without asking: when the one-click and email
          tiers both failed, it queued a headless browser to click through the
          publisher's own unsubscribe page on the reader's behalf — and again
          48 hours later from a background sweep. Nobody consented to either,
          and it is someone else's site being driven by a bot.

          So it is a button now, shown only where it can actually do something
          (`unsubUrl` is the publisher's own unsubscribe page; without one there
          is nothing to drive), and the label and the line under it say plainly
          what will happen. A reader who would rather not have us automate
          against a publisher just uses the link above instead.
        */}
        {unsubUrl ? (
          <div className="mt-3 border-t border-[color:var(--n-200)] pt-3">
            {finishWithBrowser.isSuccess ? (
              <p className="text-sm text-neutral-600" data-testid="unsubscribe-browser-queued">
                We’ll open their page and try to finish it. This can take a few minutes.
              </p>
            ) : (
              <>
                <button
                  type="button"
                  data-testid="unsubscribe-finish-for-me"
                  disabled={finishWithBrowser.isPending}
                  onClick={() => finishWithBrowser.mutate(cascade.data!.subscriptionId)}
                  className="inline-flex items-center gap-2 rounded border border-[color:var(--n-300)] px-3 py-1.5 text-sm font-medium text-[color:var(--n-900)] hover:bg-[color:var(--n-100)] disabled:opacity-60"
                >
                  {finishWithBrowser.isPending ? <Spinner announce /> : null}
                  Or let us try to finish it
                </button>
                <p className="mt-1.5 text-xs text-[color:var(--text-muted)]">
                  We’ll open {subscription?.senderDomain ?? 'their'} unsubscribe page in a browser
                  and click through it for you. Nothing happens unless you ask.
                </p>
                {finishWithBrowser.isError ? (
                  <p
                    role="alert"
                    data-testid="unsubscribe-finish-error"
                    className="mt-1.5 text-xs text-[color:var(--danger)]"
                  >
                    We couldn’t start that — use the link above instead.
                  </p>
                ) : null}
              </>
            )}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="unsubscribe-dialog-title"
      data-testid="unsubscribe-dialog"
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4 backdrop-blur-sm"
      onClick={handleDismiss}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="material-strong w-full max-w-lg rounded-2xl border border-[color:var(--material-border)] p-6 shadow-xl"
      >
        <div className="flex items-start justify-between">
          <div>
            <h2 id="unsubscribe-dialog-title" className="text-base font-semibold">
              {showStatus || !offersAlternatives
                ? `Unsubscribe from ${fromName}?`
                : 'Before you go — try one of these instead?'}
            </h2>
            {showStatus ? null : offersAlternatives ? (
              <p className="mt-1 text-sm text-neutral-600">
                We found some alternatives to <strong>{fromName}</strong> in the same category.
              </p>
            ) : (
              <p className="mt-1 text-sm text-neutral-600">
                You'll stop receiving new issues. Everything already in your inbox stays.
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Close"
            className="rounded px-2 py-1 text-sm text-muted hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            ×
          </button>
        </div>

        {showStatus ? (
          <>
            <div className="mt-4">{renderStatus()}</div>
            <div className="mt-6 flex items-center justify-end">
              <button
                type="button"
                onClick={onClose}
                disabled={cascade.isPending}
                data-testid="unsubscribe-dialog-done"
                className="rounded border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-100 disabled:opacity-50 dark:hover:bg-neutral-800"
              >
                Done
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="mt-4">
              {isLoading ? (
                <LoadingState
                  ariaLabel="Looking for alternatives"
                  className="!p-0"
                  data-testid="unsubscribe-alts-loading"
                >
                  {Array.from({ length: 3 }).map((_, i) => (
                    <Skeleton key={i} height={48} />
                  ))}
                </LoadingState>
              ) : alternatives.length === 0 ? null : (
                <ul className="space-y-2" data-testid="unsubscribe-alts-list">
                  {alternatives.map((alt) => {
                    const readLabel = formatReadTime(alt.avgReadSeconds);
                    return (
                      <li
                        key={alt.id}
                        className="flex items-center justify-between gap-3 rounded-md border border-neutral-200 p-3"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">{alt.fromName}</p>
                          <p className="text-xs text-muted">
                            {formatCost(alt.costCents)}
                            {readLabel ? ` · ${readLabel}` : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleSwap(alt)}
                          disabled={swap.isPending}
                          data-testid={`unsubscribe-alt-swap-${alt.id}`}
                          className="rounded bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-800 disabled:opacity-50 dark:bg-white dark:hover:bg-neutral-100"
                        >
                          Swap
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="mt-6 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={handleDismiss}
                className="rounded border border-[color:var(--success)] px-3 py-1.5 text-sm font-medium text-[color:var(--success)] hover:bg-[color:var(--success)] hover:text-[color:var(--n-50)]"
              >
                Keep subscription
              </button>
              <button
                type="button"
                onClick={handleUnsubOnly}
                disabled={subsQuery.isLoading}
                data-testid="unsubscribe-dialog-unsub"
                className="rounded border border-[color:var(--danger)] px-3 py-1.5 text-sm font-medium text-[color:var(--danger)] hover:bg-[color:var(--danger)] hover:text-[color:var(--n-50)] disabled:opacity-50"
              >
                {offersAlternatives ? 'Unsubscribe anyway' : 'Unsubscribe'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
