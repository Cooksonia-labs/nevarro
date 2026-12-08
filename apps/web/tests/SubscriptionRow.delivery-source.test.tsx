import { describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { cleanup, render, screen } from '@testing-library/react';
import type { SubscriptionListItem } from '@nevarro/api-client';
import { SubscriptionRow } from '../src/components/cost/SubscriptionRow';

/**
 * `ACTIVE` has always described two materially different situations — the
 * publisher mails you, or Nevarro reads a public feed and the publisher has
 * never heard of you — and the row rendered them identically.
 *
 * These assert on the *rendered words*, not on the props going in, because the
 * defect being fixed was never a missing value. `deliverySource` has been
 * persisted since #393 and read by nothing; a test that checked the prop was
 * passed would have passed against the broken UI too.
 */

function sub(partial: Partial<SubscriptionListItem> = {}): SubscriptionListItem {
  return {
    id: 'sub-1',
    senderId: 'snd-1',
    senderName: 'Sender',
    senderDomain: 'example.com',
    category: null,
    status: 'ACTIVE',
    deliverySource: 'UNKNOWN',
    deliverySourceInferred: false,
    publisherSignupUrl: null,
    monthlyCostCents: 0,
    issuesReceivedLast90Days: 10,
    issuesReadLast90Days: 5,
    issuesUnreadLast30Days: 0,
    readRate: 0.5,
    costPerReadCents: null,
    ...partial,
  };
}

function renderRow(item: SubscriptionListItem) {
  render(
    <MemoryRouter>
      <ul>
        <SubscriptionRow sub={item} costPerReadQuartile={null} />
      </ul>
    </MemoryRouter>,
  );
}

describe('SubscriptionRow — delivery source', () => {
  it('qualifies a feed-fed row and a publisher-fed row differently', () => {
    renderRow(sub({ deliverySource: 'RSS' }));
    expect(screen.getByTestId('delivery-source')).toHaveTextContent('via web feed');

    cleanup();
    renderRow(sub({ deliverySource: 'PUBLISHER' }));
    expect(screen.getByTestId('delivery-source')).toHaveTextContent('direct from publisher');
  });

  it('renders no qualifier at all when nothing is being delivered', () => {
    // UNKNOWN is the absence of an answer. A third label would read as a third
    // kind of working, which is the conflation this change exists to remove.
    renderRow(sub({ deliverySource: 'UNKNOWN' }));
    expect(screen.queryByTestId('delivery-source')).toBeNull();
  });

  it('does not let a backfilled guess read as an observation', () => {
    renderRow(sub({ deliverySource: 'RSS', deliverySourceInferred: true }));
    expect(screen.getByTestId('delivery-source')).toHaveTextContent('via web feed (assumed)');
  });

  it('offers Subscribe directly only where the server supplied a URL', () => {
    renderRow(sub({ deliverySource: 'RSS', publisherSignupUrl: 'https://pub.example/join' }));
    expect(screen.getByTestId('subscribe-directly')).toHaveAttribute(
      'href',
      'https://pub.example/join',
    );

    // A PUBLISHER row is already on the best channel, so the server withholds
    // the URL and there is nothing to offer.
    cleanup();
    renderRow(sub({ deliverySource: 'PUBLISHER', publisherSignupUrl: null }));
    expect(screen.queryByTestId('subscribe-directly')).toBeNull();
  });

  it('renders the row rather than crashing when the field is absent entirely', () => {
    // A client ahead of a server that does not send the field yet, or a cached
    // response from before it existed. `deliverySourceCopy` used to return
    // `undefined` for anything outside the union and the row destructured it, so
    // one missing field threw and took down the *whole subscriptions list* —
    // a page-level crash to avoid omitting six words.
    const legacy = sub();
    delete (legacy as Partial<SubscriptionListItem>).deliverySource;

    renderRow(legacy);
    expect(screen.getByTestId('subscription-row')).toBeInTheDocument();
    expect(screen.queryByTestId('delivery-source')).toBeNull();
  });

  it('keeps the stopped badge and the source qualifier as separate facts', () => {
    // Whether it runs is one fact; how it arrives is another. Showing one must
    // never suppress the other, or a stopped RSS row would silently lose the
    // provenance that explains what it will resume doing.
    //
    // The badge reads "Not delivering", not "Paused": the status stays PAUSED
    // (the cascade refuses to claim the publisher accepted), but that is an
    // internal state name, and after clicking "Unsubscribe" it named a weaker
    // action than the one taken.
    renderRow(sub({ status: 'PAUSED', deliverySource: 'RSS' }));
    expect(screen.getByText('Not delivering')).toBeInTheDocument();
    expect(screen.getByTestId('delivery-source')).toHaveTextContent('via web feed');
  });
});
