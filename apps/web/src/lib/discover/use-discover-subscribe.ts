import { useState } from 'react';
import { useNewsletterSubscription, useSubscribe } from '@nevarro/hooks';
import { useToast } from '../toast';
import { triggerSubscribeDelight } from '../delight/subscribe-delight';
import { SEARCH_BASE } from '../config';
import type { DiscoverItem } from './merge';
import type { NewsletterPlan } from '@nevarro/api-client';

/**
 * Subscribing to a discovered newsletter — the whole behaviour, once.
 *
 * Lifted out of `NewsletterDiscover` when the assistant's Discover mode started
 * returning real catalog results. Both surfaces answer "what could I subscribe
 * to?", so both must subscribe the *same* way: a paid newsletter opens the price
 * portal rather than subscribing instantly, the celebration fires on success
 * only, a failure says so, and exactly one row shows as pending.
 *
 * Every one of those is a rule someone had to learn the hard way, and each is a
 * rule a second copy would eventually get wrong.
 */
export interface DiscoverSubscribeApi {
  /** Subscribe, or open the price portal when the newsletter is paid. */
  subscribe: (item: DiscoverItem, origin?: { x: number; y: number }) => void;
  unsubscribe: (id: string) => void;
  /** The one row mid-flight, never "something is in flight". */
  pendingId: string | null;
  /** Non-null while the price portal is open; render `PaidNewsletterPortal` with it. */
  portalItem: DiscoverItem | null;
  confirmPaid: (plan: NewsletterPlan) => void;
  closePortal: () => void;
}

export function useDiscoverSubscribe(): DiscoverSubscribeApi {
  const { showToast } = useToast();
  const { unsubscribe } = useNewsletterSubscription({ baseUrl: SEARCH_BASE });
  // Subscribing also materializes a real inbox subscription (Node API) and seeds
  // the newsletter's recent issues, so subscribing actually populates the inbox.
  const subscribeMutation = useSubscribe();
  const [portalItem, setPortalItem] = useState<DiscoverItem | null>(null);

  const subscribeTo = (
    item: DiscoverItem,
    origin?: { x: number; y: number },
    plan?: { priceCents: number; period: string },
  ) => {
    subscribeMutation.mutate(
      {
        newsletterId: item.id,
        name: item.name,
        domain: item.domain,
        ...(item.signupUrl ? { signupUrl: item.signupUrl } : {}),
        category: item.category ?? null,
        ...(plan ? { costCents: plan.priceCents, period: plan.period } : {}),
        // Sent on every subscribe, not just those through the price portal: a
        // first-ever subscribe is what creates the source row the paid gate reads.
        ...(item.paid ? { paid: true } : {}),
      },
      {
        // Celebrate on success only, and say so when it fails. Firing the
        // delight optimistically meant a dead search service produced confetti,
        // a ping and a button that never changed — indistinguishable from an
        // inert control.
        //
        // The toast is not decoration on top of the delight: `playPing` and
        // `popFireworks` are each independently gated on the sound and
        // reduced-motion prefs, so for a reader who has quieted both, success
        // was previously indistinguishable from nothing happening. Every other
        // subscribe surface (`DiscoverSpace`, `SourcesGrid`) already says so.
        onSuccess: () => {
          triggerSubscribeDelight(origin);
          showToast({ variant: 'success', message: `Subscribed to ${item.name}.` });
        },
        onError: () =>
          showToast({
            variant: 'error',
            message: `Couldn't subscribe to ${item.name}. Try again.`,
          }),
      },
    );
  };

  /**
   * Which single row is mid-flight — not whether *anything* is.
   *
   * Read off the mutation's own variables rather than tracked separately, so it
   * cannot drift out of sync with the request it describes. Feeding a global
   * "is pending" to every card greyed out the whole list on one subscribe.
   */
  const subscribeInFlight = subscribeMutation.isPending ? subscribeMutation.variables : undefined;
  const pendingId: string | null = subscribeInFlight
    ? // `SubscribeInput` is a union — Discover always sends the catalog shape,
      // but narrow rather than assume so a future caller can't slip past.
      'newsletterId' in subscribeInFlight
      ? subscribeInFlight.newsletterId
      : subscribeInFlight.senderId
    : unsubscribe.isPending
      ? (unsubscribe.variables ?? null)
      : null;

  return {
    subscribe: (item, origin) => {
      // Paid newsletters open the payment portal instead of subscribing
      // instantly; the celebration fires on confirm there, not here.
      if (item.paid && item.plans.length > 0) {
        setPortalItem(item);
        return;
      }
      subscribeTo(item, origin);
    },
    unsubscribe: (id) => unsubscribe.mutate(id),
    pendingId,
    portalItem,
    confirmPaid: (plan) => {
      if (!portalItem) return;
      // Both halves of the plan travel: Node has no billing-cycle column, but
      // the search service's cost tracker records `period` alongside
      // `priceCents`, and sending one without the other stores half a plan.
      subscribeTo(portalItem, undefined, { priceCents: plan.priceCents, period: plan.period });
      setPortalItem(null);
    },
    closePortal: () => setPortalItem(null),
  };
}
