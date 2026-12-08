import { describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { SourceSubscriptionStatus } from '@nevarro/api-client';
import { SubscriptionStatusModal } from '../src/components/sources/SubscriptionStatusModal';

function status(overrides: Partial<SourceSubscriptionStatus> = {}): SourceSubscriptionStatus {
  return {
    subscriptionId: 'sub-1',
    sourceId: 'src-1',
    sourceName: 'Aviation Week',
    domain: 'aviationweek.com',
    provisionState: 'ACTIVE',
    detail: null,
    verificationUrl: null,
    deliverySource: 'UNKNOWN',
    deliverySourceInferred: false,
    publisherSignupUrl: null,
    ingestAddress: null,
    issuesSeeded: 0,
    deliverableIssues: 0,
    feedDeliversExcerpts: null,
    // The conservative default: an underived row claims no reason. Tests that
    // care about the reason set it explicitly.
    serviceState: 'NEEDS_RECIPE',
    updatedAt: '2026-08-01T00:00:00.000Z',
    ...overrides,
  };
}

function renderModal(props: Partial<Parameters<typeof SubscriptionStatusModal>[0]> = {}) {
  const onClose = vi.fn();
  const onContinue = vi.fn();
  const onRetry = vi.fn();
  render(
    <SubscriptionStatusModal
      open
      onClose={onClose}
      status={status()}
      sourceName="Aviation Week"
      domain="aviationweek.com"
      onContinue={onContinue}
      onRetry={onRetry}
      {...props}
    />,
  );
  return { onClose, onContinue, onRetry };
}

describe('SubscriptionStatusModal', () => {
  it('renders nothing when closed', () => {
    renderModal({ open: false });
    expect(screen.queryByTestId('subscription-status-modal')).toBeNull();
  });

  it('shows a pending state while the first request is still in flight', () => {
    renderModal({ status: null });
    expect(screen.getByTestId('subscription-state-PENDING')).toBeInTheDocument();
    expect(screen.getByText('Setting up your subscription')).toBeInTheDocument();
  });

  it('counts what the reader can open, not what this subscribe inserted', () => {
    // `issuesSeeded` is 0 for every subscriber after the first — an edition is
    // stored once per publication and shared — so counting it told subscriber #2
    // of a healthy publication that there was nothing there.
    renderModal({
      status: status({
        provisionState: 'ACTIVE',
        issuesSeeded: 0,
        deliverableIssues: 3,
        detail: '3 recent editions are ready to read.',
      }),
    });
    expect(screen.getByText('You’re subscribed')).toBeInTheDocument();
    expect(screen.getByText(/3 recent editions are already in your inbox/)).toBeInTheDocument();
    expect(screen.getByTestId('subscription-status-done')).toBeInTheDocument();
  });

  it('shows the verification handoff with the requested copy', () => {
    renderModal({
      status: status({
        provisionState: 'VERIFICATION_REQUIRED',
        verificationUrl: 'https://aviationweek.com/subscribe',
      }),
    });
    // Copy states what the reader does, and how long it takes. "Complete
    // publisher verification" described our internal state, not their task.
    expect(screen.getByText('One quick step at the publisher')).toBeInTheDocument();
    expect(screen.getByText(/open their page with your address ready/)).toBeInTheDocument();
    expect(screen.getByText(/ten seconds/)).toBeInTheDocument();
    expect(screen.getByTestId('subscription-status-continue')).toBeInTheDocument();
    expect(screen.getByTestId('subscription-status-later')).toBeInTheDocument();
  });

  it('fires Continue for the verification state', () => {
    const { onContinue } = renderModal({
      status: status({
        provisionState: 'VERIFICATION_REQUIRED',
        verificationUrl: 'https://aviationweek.com/subscribe',
      }),
    });
    fireEvent.click(screen.getByTestId('subscription-status-continue'));
    expect(onContinue).toHaveBeenCalledOnce();
  });

  it('offers a retry on a failed setup', () => {
    const { onRetry } = renderModal({
      status: status({ provisionState: 'FAILED', detail: 'No feed and no signup page.' }),
    });
    // An underived row owns the shortfall rather than blaming the publisher: we
    // do not know that anyone asked for a human, so we do not say so.
    expect(screen.getByText('We couldn’t finish this one')).toBeInTheDocument();
    expect(screen.getByText('No feed and no signup page.')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('subscription-status-retry'));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  /**
   * These use VERIFICATION_REQUIRED, not FAILED, because that is what the server
   * emits for anything it has a page for.
   *
   * `decideProvisioning` runs feed → paid → provider → signupUrl → FAILED, and
   * rule 4 is a bare `if (input.signupUrl)`. So a paid publication (rule 2) and
   * a CAPTCHA-gated one (rule 4) both land on VERIFICATION_REQUIRED; FAILED is
   * reached only with no feed *and* no signup URL. An earlier version of these
   * tests asserted the paid wording on a `FAILED` + `ASSISTED_PAID` fixture —
   * a state the server cannot produce — so they passed while a paying reader
   * still read "One quick step at the publisher".
   */
  it('says a publisher asked for a human, when one did', () => {
    renderModal({
      status: status({ provisionState: 'VERIFICATION_REQUIRED', serviceState: 'ASSISTED' }),
    });
    expect(screen.getByText('One quick step at the publisher')).toBeInTheDocument();
    expect(screen.getByTestId('subscription-state-VERIFICATION_REQUIRED')).toHaveAttribute(
      'data-handoff',
      'human',
    );
    // Not our failure, so not a red dot.
    expect(screen.getByTestId('state-dot')).toHaveAttribute('data-tone', 'neutral');
  });

  it('paints only a real gap as an error', () => {
    // A paid publication and a publisher asking for a human are both working as
    // intended. Painting them red trains the reader to read a normal step as a
    // broken one — and the colour is the entire signal, since the dot carries
    // no text.
    renderModal({
      status: status({ provisionState: 'VERIFICATION_REQUIRED', serviceState: 'ASSISTED_PAID' }),
    });
    expect(screen.getByTestId('state-dot')).toHaveAttribute('data-tone', 'neutral');
    cleanup();

    renderModal({ status: status({ provisionState: 'FAILED', serviceState: 'NEEDS_RECIPE' }) });
    expect(screen.getByTestId('state-dot')).toHaveAttribute('data-tone', 'danger');
  });

  it('names the price rather than calling it one quick step', () => {
    // The failure this prevents: a $39.99/mo paywall and a CAPTCHA-gated free
    // newsletter rendering the identical screen, so money is only mentioned once
    // the reader is already at the publisher's checkout.
    //
    // The real shape, taken from `decideProvisioning` rule 2: paid resolves to
    // VERIFICATION_REQUIRED with `verificationUrl` set.
    renderModal({
      status: status({
        provisionState: 'VERIFICATION_REQUIRED',
        serviceState: 'ASSISTED_PAID',
        verificationUrl: 'https://theinformation.com/subscribe',
        ingestAddress: 'u-a1b2c3d4+info@in.nevarroapp.com',
      }),
    });

    expect(screen.getByText('This one you pay for directly')).toBeInTheDocument();
    expect(screen.queryByText('One quick step at the publisher')).toBeNull();
    // Still not a dead end: the address is there to sign up with.
    expect(screen.getByTestId('delivery-address-value')).toHaveValue(
      'u-a1b2c3d4+info@in.nevarroapp.com',
    );
  });

  it('lets the server’s own words win, whatever the reason', () => {
    // The server can name the actual price; the client defaults cannot.
    renderModal({
      status: status({
        provisionState: 'FAILED',
        serviceState: 'ASSISTED_PAID',
        detail: 'The Information is $399/year. You pay them directly.',
      }),
    });
    expect(screen.getByText('The Information is $399/year. You pay them directly.')).toBeVisible();
  });

  it('a failed setup is a handoff, not a dead end', () => {
    // The rung-4 promise: the worst a reader meets is a page opening with their
    // address ready. FAILED used to withhold the address and offer only "Try
    // again", which re-runs the automation that just did not finish — the less
    // likely of the two paths to work.
    const { onContinue } = renderModal({
      status: status({
        provisionState: 'FAILED',
        detail: 'Blocked by a CAPTCHA.',
        ingestAddress: 'u-a1b2c3d4+aviation@in.nevarroapp.com',
        publisherSignupUrl: 'https://aviationweek.com/subscribe',
      }),
    });
    expect(screen.getByTestId('delivery-address-value')).toHaveValue(
      'u-a1b2c3d4+aviation@in.nevarroapp.com',
    );
    fireEvent.click(screen.getByTestId('subscription-status-finish-yourself'));
    expect(onContinue).toHaveBeenCalledOnce();
  });

  it('offers no false hope when there is genuinely nowhere to send them', () => {
    // Honesty cuts both ways: with no signup URL there is no page to open, so
    // the handoff button must not appear pretending there is.
    renderModal({ status: status({ provisionState: 'FAILED', detail: 'Publisher is gone.' }) });
    expect(screen.queryByTestId('subscription-status-finish-yourself')).not.toBeInTheDocument();
  });

  it('says which kind of subscribed, and does not conflate the two', () => {
    // The whole point. "You're subscribed" is equally true of an RSS-fed row and
    // a publisher-confirmed one, and the modal used to say the same thing for
    // both — so a reader could not tell whether the publisher had ever heard of
    // them.
    renderModal({ status: status({ deliverySource: 'PUBLISHER' }) });
    expect(screen.getByTestId('delivery-source-detail')).toHaveTextContent(/directly/i);
    expect(screen.queryByText(/public feed/i)).toBeNull();
  });

  it('says the publisher has not been told, for a feed-fed subscription', () => {
    renderModal({ status: status({ deliverySource: 'RSS', deliverableIssues: 4 }) });
    expect(screen.getByTestId('delivery-source-detail')).toHaveTextContent(
      /has not been told about you/i,
    );
  });

  it('marks an inferred source as assumed rather than presenting it as observed', () => {
    // A backfilled guess and a watched observation must not read identically —
    // that is the entire reason the column is persisted alongside the value.
    renderModal({
      status: status({ deliverySource: 'RSS', deliverySourceInferred: true, deliverableIssues: 2 }),
    });
    expect(screen.getByTestId('delivery-source-detail')).toHaveTextContent(/assumed/i);
  });

  it('says nothing about delivery when nothing is being delivered', () => {
    // UNKNOWN is the absence of an answer, not a third kind of working.
    renderModal({ status: status({ deliverySource: 'UNKNOWN' }) });
    expect(screen.queryByTestId('delivery-source-detail')).toBeNull();
  });

  it('says nothing about thickness when the feed is delivering full editions', () => {
    // Conditional, not boilerplate: Substack and Ghost feeds are full text
    // (measured median 23.7 KB and 30.8 KB per item), so a blanket "this may be
    // an excerpt" would be false for the publishers where RSS is already
    // excellent — and a warning that is usually wrong is ignored.
    renderModal({
      status: status({ deliverySource: 'RSS', deliverableIssues: 6, feedDeliversExcerpts: false }),
    });
    expect(screen.queryByTestId('thin-feed-note')).toBeNull();
  });

  it('flags a feed that has delivered nothing', () => {
    renderModal({ status: status({ deliverySource: 'RSS', deliverableIssues: 0 }) });
    expect(screen.getByTestId('thin-feed-note')).toHaveAttribute('data-thinness', 'empty');
  });

  it('flags a feed that delivers summaries rather than articles', () => {
    // The case a reader would actually want flagged, and the one the old check
    // could never see: eight editions seeded fine, and every one of them is a
    // headline and a link.
    renderModal({
      status: status({ deliverySource: 'RSS', deliverableIssues: 8, feedDeliversExcerpts: true }),
    });
    const note = screen.getByTestId('thin-feed-note');
    expect(note).toHaveAttribute('data-thinness', 'excerpts');
    expect(note).toHaveTextContent(/summaries rather than full articles/i);
  });

  it('never contradicts its own headline for the second subscriber', () => {
    // The exact payload `subscribeUserToSource` returns to subscriber #2 of a
    // healthy publication: nothing inserted, eight readable. This used to render
    // "8 recent editions ... are ready to read" and "Nothing has arrived from
    // this feed yet" one sentence apart.
    renderModal({
      status: status({
        provisionState: 'ACTIVE',
        deliverySource: 'RSS',
        issuesSeeded: 0,
        deliverableIssues: 8,
        feedDeliversExcerpts: false,
        detail: "8 recent editions from the publisher's feed are ready to read.",
      }),
    });
    expect(screen.getByText(/8 recent editions are already in your inbox/)).toBeInTheDocument();
    expect(screen.queryByTestId('thin-feed-note')).toBeNull();
  });

  it('hands over the reader’s address in the verification handoff', () => {
    // The reason the field exists. Continue opens the publisher's signup form;
    // without an address the reader types their personal inbox and the edition
    // never reaches Nevarro at all.
    renderModal({
      status: status({
        provisionState: 'VERIFICATION_REQUIRED',
        verificationUrl: 'https://pub.example/join',
        ingestAddress: 'u-abcd1234+pub@in.nevarroapp.com',
      }),
    });
    expect(screen.getByTestId('delivery-address-value')).toHaveValue(
      'u-abcd1234+pub@in.nevarroapp.com',
    );
    expect(screen.getByTestId('delivery-address-field')).toHaveTextContent(/use this address/i);
  });

  it('offers the address on an RSS subscription, where moving to email is an upgrade', () => {
    renderModal({
      status: status({
        deliverySource: 'RSS',
        deliverableIssues: 4,
        feedDeliversExcerpts: false,
        ingestAddress: 'u-abcd1234+pub@in.nevarroapp.com',
      }),
    });
    expect(screen.getByTestId('delivery-address-value')).toHaveValue(
      'u-abcd1234+pub@in.nevarroapp.com',
    );
  });

  it('offers no address when the publisher is already delivering, or the row is cancelled', () => {
    // Nothing to do with it in either case, and an address shown for no reason
    // reads as a task the reader has not completed.
    renderModal({
      status: status({ deliverySource: 'PUBLISHER', ingestAddress: 'u-abcd1234+pub@x.com' }),
    });
    expect(screen.queryByTestId('delivery-address-field')).toBeNull();

    cleanup();
    // The server withholds it on CANCELLED; assert the client does not invent one.
    renderModal({ status: status({ provisionState: 'CANCELLED', ingestAddress: null }) });
    expect(screen.queryByTestId('delivery-address-field')).toBeNull();
  });

  it('never renders an address the server withheld', () => {
    renderModal({
      status: status({
        provisionState: 'VERIFICATION_REQUIRED',
        verificationUrl: 'https://pub.example/join',
        ingestAddress: null,
      }),
    });
    expect(screen.queryByTestId('delivery-address-field')).toBeNull();
    // …and the handoff still works, just without the address.
    expect(screen.getByTestId('subscription-status-continue')).toBeInTheDocument();
  });

  it('offers subscribing directly as a secondary action, never the primary one', () => {
    renderModal({
      status: status({ deliverySource: 'RSS', publisherSignupUrl: 'https://pub.example/join' }),
    });
    const link = screen.getByTestId('subscription-status-subscribe-directly');
    expect(link).toHaveAttribute('href', 'https://pub.example/join');
    // Done stays the primary button: the subscription works, so this is an
    // offer of a better channel and not a demand that the user go fix something.
    expect(screen.getByTestId('subscription-status-done')).toBeInTheDocument();
  });

  it('does not offer subscribing directly when the server withheld a URL', () => {
    renderModal({ status: status({ deliverySource: 'PUBLISHER', publisherSignupUrl: null }) });
    expect(screen.queryByTestId('subscription-status-subscribe-directly')).toBeNull();
  });

  it('closes on Escape and on a backdrop click, but not on a panel click', () => {
    const { onClose } = renderModal();

    fireEvent.click(screen.getByTestId('subscription-status-modal').firstElementChild!);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('subscription-status-modal'));
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('is a labelled modal dialog and takes focus on open', () => {
    renderModal();
    const dialog = screen.getByTestId('subscription-status-modal');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-labelledby', 'subscription-status-title');
    expect(dialog.firstElementChild).toHaveFocus();
  });
});
