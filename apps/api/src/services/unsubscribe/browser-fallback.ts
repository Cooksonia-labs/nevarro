import type { PrismaClient } from '@prisma/client';
import type { FastifyBaseLogger } from 'fastify';
import type { Config } from '../../config.js';
import type { UnsubscribeCascadeQueues } from './cascade.js';

/**
 * Tier 3 of the unsubscribe cascade, and the **only** place in the codebase
 * that may enqueue it.
 *
 * Tier 3 launches a real headless Chromium, navigates to the publisher's own
 * unsubscribe page and clicks whatever matches
 * `/unsubscribe|opt.?out|remove me|stop emails/i`, then a confirm control. It
 * is someone else's website being driven by a bot.
 *
 * It used to run automatically from two call sites — `runUnsubscribeCascade`
 * when tiers 1-2 failed, and `checkUnsubConfirmation` 48 hours later if issues
 * kept arriving. Neither asked. Both are gone, and this function exists so
 * there is exactly one door to tier 3 and it only opens when a reader pushes
 * it, for one named subscription, one attempt at a time. Do not call it from a
 * worker, a sweep, or a retry: if there is no reader in the request, there is
 * no consent, and the correct outcome is `MANUAL_REQUIRED`.
 *
 * Deliberately **no stored consent flag** on `Subscription`. Consent here is
 * per-attempt and expires with the request — a persisted "you may drive a
 * browser for this newsletter" boolean would recreate the thing being removed,
 * just with an audit trail. That also means no migration.
 */

export type BrowserUnsubscribeOutcome =
  | { ok: true; tier: 3 }
  /** The operator switched the browser tier off entirely. */
  | { ok: false; reason: 'disabled' }
  /** No publisher page to drive — nothing tier 3 could do. */
  | { ok: false; reason: 'no-http-link' }
  /** Already finished, or never attempted, so there is nothing to finish. */
  | { ok: false; reason: 'not-pending'; unsubState: string };

export interface BrowserUnsubscribeDeps {
  prisma: PrismaClient;
  logger: FastifyBaseLogger;
  config: Config;
  queues: UnsubscribeCascadeQueues;
}

/**
 * Queue one consented browser attempt for one subscription.
 *
 * Scoped by `userId` by the caller (the route 404s a subscription that is not
 * the requester's) and re-checked here against `unsubState`, so a double-click
 * or a replayed request cannot queue two browser runs at the same publisher.
 */
export async function requestBrowserUnsubscribe(
  deps: BrowserUnsubscribeDeps,
  subscription: { id: string; listUnsubscribeHttp: string | null; unsubState: string },
): Promise<BrowserUnsubscribeOutcome> {
  const { prisma, logger, config, queues } = deps;

  if (!config.UNSUB_BROWSER_ENABLED) {
    return { ok: false, reason: 'disabled' };
  }

  // Only from the state the cascade actually leaves behind when it gives up.
  // Anything else is a stale client: `UNSUBSCRIBED` is done, `PENDING` already
  // has a browser run queued, and `NONE` means tiers 1-2 were never tried — so
  // a browser is the wrong next step in every one of them.
  if (subscription.unsubState !== 'MANUAL_REQUIRED') {
    return { ok: false, reason: 'not-pending', unsubState: subscription.unsubState };
  }

  if (!subscription.listUnsubscribeHttp) {
    return { ok: false, reason: 'no-http-link' };
  }

  await queues.playwrightQueue.add('unsubscribe-playwright', {
    subscriptionId: subscription.id,
  });
  await prisma.subscription.update({
    where: { id: subscription.id },
    data: { unsubState: 'PENDING', unsubUpdatedAt: new Date() },
  });

  logger.info(
    { subscriptionId: subscription.id, tier: 3, consent: 'explicit' },
    'browser unsubscribe queued at the reader’s request',
  );
  return { ok: true, tier: 3 };
}
