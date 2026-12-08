import { useMemo } from 'react';
import { useCatalogSubscriptions } from '@nevarro/hooks';
import type { AskCitation, CitationNewsletter } from '@nevarro/api-client';
import { SEARCH_BASE } from '../../lib/config';
import type { DiscoverItem } from '../../lib/discover/merge';
import { useDiscoverSubscribe } from '../../lib/discover/use-discover-subscribe';
import { DiscoverCard } from '../discover/DiscoverCard';
import { PaidNewsletterPortal } from '../inbox/PaidNewsletterPortal';

/**
 * Discover results in the Ask panel — the answer to "find me cooking
 * newsletters".
 *
 * Renders the *same* `DiscoverCard` the Discover space does, subscribing
 * through the *same* `useDiscoverSubscribe`. Asking the assistant and browsing
 * Discover are the same question, so they get the same card and the same
 * button; a second implementation would drift, and a reader would meet two
 * different products.
 *
 * These are citations rather than a separate payload, so the `[n]` markers in
 * the answer still line up with the cards, and the grounding contract is
 * untouched: the catalog supplies every name, count and link, and the model
 * only writes the sentence above them.
 */
export function AskNewsletterResults({ citations }: { citations: AskCitation[] }) {
  const { subscribe, unsubscribe, pendingId, portalItem, confirmPaid, closePortal } =
    useDiscoverSubscribe();
  /**
   * Live subscription state, overlaid on the citation's stored `subscribed`.
   *
   * The citation is a *snapshot* taken when the answer was generated and then
   * persisted with the message. Without this the card never updates: subscribing
   * really worked — the row lands in the database — but the button went on
   * saying "Subscribe", which is indistinguishable from an inert control. It
   * also means re-opening last week's conversation no longer claims you are not
   * subscribed to something you since subscribed to.
   *
   * Same hook and same query key the Discover space uses, so one subscribe
   * updates both surfaces.
   */
  const { data: subscriptions } = useCatalogSubscriptions({ baseUrl: SEARCH_BASE });
  const subscribedIds = useMemo(
    () => new Set((subscriptions ?? []).map((s) => s.id)),
    [subscriptions],
  );

  const items = citations.flatMap((c) =>
    c.newsletter
      ? [
          {
            ...toDiscoverItem(c.newsletter),
            // The live answer wins, but only once it has loaded; until then the
            // snapshot is the best available and is usually right.
            subscribed: subscriptions
              ? subscribedIds.has(c.newsletter.id)
              : c.newsletter.subscribed,
          },
        ]
      : [],
  );
  if (items.length === 0) return null;

  return (
    <>
      <ul className="mt-2 flex flex-col gap-2" aria-label="Newsletters found">
        {items.map((item) => (
          <DiscoverCard
            key={item.id}
            item={item}
            pending={pendingId === item.id}
            onSubscribe={(origin) => subscribe(item, origin)}
            onUnsubscribe={() => unsubscribe(item.id)}
          />
        ))}
      </ul>
      {portalItem ? (
        <PaidNewsletterPortal
          item={portalItem}
          pending={pendingId === portalItem.id}
          onConfirm={confirmPaid}
          onClose={closePortal}
        />
      ) : null}
    </>
  );
}

/**
 * The wire shape → the shape the card renders.
 *
 * Optional catalog enrichment is spread conditionally rather than passed as
 * `undefined`: `DiscoverCard` renders these fields on presence, so a web hit
 * with no known readership must not arrive carrying `subscribers: 0` and claim
 * "0 readers".
 */
function toDiscoverItem(n: CitationNewsletter): DiscoverItem {
  return {
    id: n.id,
    name: n.name,
    domain: n.domain,
    description: n.description,
    source: n.source,
    signupUrl: n.signupUrl,
    subscribed: n.subscribed,
    paid: n.paid,
    plans: n.plans.map((p) => ({
      label: p.label ?? '',
      priceCents: p.priceCents,
      period: p.period ?? '',
      url: p.url ?? '',
    })),
    ...(n.category ? { category: n.category } : {}),
    ...(n.subscribers != null ? { subscribers: n.subscribers } : {}),
    ...(n.hot ? { hot: n.hot } : {}),
    ...(n.founded ? { founded: n.founded } : {}),
    ...(n.author ? { author: n.author } : {}),
  };
}
