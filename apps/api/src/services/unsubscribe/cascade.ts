/**
 * The three-tier unsubscribe cascade, extracted so there is exactly one of it.
 *
 * Tiers, in order of how much we trust them:
 *   1. **RFC 8058 one-click** — the publisher told us where to POST. Inline.
 *   2. **mailto** — send an unsubscribe email and queue a delayed confirmation
 *      check. Inline (both are a single queue hop).
 *   3. **Headless browser** — queued to the dedicated Playwright worker, or
 *      `MANUAL_REQUIRED` when there's no HTTP link to drive.
 *
 * Previously this lived inline in `POST /subscriptions/:id/unsubscribe`. It now
 * has a second caller (the subscription manager's source-level unsubscribe), and
 * two copies of a state machine that talks to publishers is exactly the kind of
 * drift that ends with a user unsubscribed in one view and not the other.
 *
 * Ownership is the *caller's* job — this function assumes the subscription has
 * already been proven to belong to the user.
 *
 * **Delivery stops here regardless of what the publisher does.** Only tiers 1
 * and 3 (and a tier-2 confirmed by silence) ever set `status = UNSUBSCRIBED`,
 * so before this every non-success outcome — `MANUAL_REQUIRED`, `PENDING`,
 * `EMAIL_SENT` — left `status = ACTIVE`, and `ACTIVE` is exactly what the
 * 6-hourly discovery feed refresh selects on. A user who asked to unsubscribe
 * from an RSS-sourced subscription (no List-Unsubscribe headers, so every tier
 * declines) kept receiving a new edition every six hours, forever, while the
 * dialog told them we couldn't finish. The two questions are separate and are
 * now answered separately:
 *
 *   - `status`     — do we still deliver this to the user? (ours to decide)
 *   - `unsubState` — did the publisher accept the unsubscribe? (theirs)
 *
 * `PAUSED` is the honest middle: stop delivering, don't claim the publisher
 * ever heard about it. It already existed in the enum and already renders as a
 * badge, so nothing migrates.
 */

import type { PrismaClient } from '@prisma/client';
import type { FastifyBaseLogger } from 'fastify';
import { unsubscribeRfc8058 } from './rfc8058.js';
import { unsubscribeMailto } from './mailto-unsub.js';
import { recordSubscriptionCancellationSaving } from '../subscriptions-service.js';
import type {
  EmailSendJobData,
  UnsubCheckJobData,
  UnsubPlaywrightJobData,
} from '../../workers/queues.js';
import type { JobsOptions } from 'bullmq';

/** Minimal queue surface the cascade needs (BullMQ Queue or a test fake). */
export interface UnsubQueueLike<TData> {
  add(name: string, data: TData, opts?: JobsOptions): Promise<unknown>;
}

export interface UnsubscribeCascadeQueues {
  emailSendQueue: UnsubQueueLike<EmailSendJobData>;
  unsubCheckQueue: UnsubQueueLike<UnsubCheckJobData>;
  playwrightQueue: UnsubQueueLike<UnsubPlaywrightJobData>;
  fetchImpl?: typeof fetch;
}

export interface RunCascadeDeps {
  prisma: PrismaClient;
  logger: FastifyBaseLogger;
  queues: UnsubscribeCascadeQueues;
}

export interface CascadeResult {
  /**
   * Which tier the attempt ended on.
   *
   * Never 3. The cascade runs the two tiers it can run on the reader's behalf
   * without touching anyone else's website; tier 3 is only ever reached by an
   * explicit, per-attempt request to `POST /subscriptions/:id/unsubscribe/finish`
   * (see `requestBrowserUnsubscribe`), which reports tier 3 itself. The wire
   * type stays `1 | 2 | 3` because that endpoint shares this response shape.
   */
  tier: 1 | 2;
}

export async function runUnsubscribeCascade(
  deps: RunCascadeDeps,
  userId: string,
  subscription: { id: string; listUnsubscribeHttp: string | null },
): Promise<CascadeResult> {
  const { prisma, logger, queues } = deps;

  let tier: 1 | 2 = 1;
  const tier1 = await unsubscribeRfc8058(
    {
      prisma,
      logger,
      ...(queues.fetchImpl ? { fetchImpl: queues.fetchImpl } : {}),
    },
    subscription.id,
  );

  if (!tier1.success) {
    const tier2 = await unsubscribeMailto(
      {
        prisma,
        emailSendQueue: queues.emailSendQueue,
        unsubCheckQueue: queues.unsubCheckQueue,
        logger,
      },
      subscription.id,
    );
    tier = 2;

    if (!tier2.success) {
      // Both tiers failed. This used to queue tier 3 — a real headless
      // Chromium driven through the publisher's own unsubscribe page, clicking
      // whatever matched /unsubscribe|opt.?out|remove me|stop emails/i —
      // automatically, whenever `listUnsubscribeHttp` happened to be set.
      // Nobody asked for that, and it is the publisher's site being
      // bot-driven, so it now stops here and waits to be asked.
      //
      // `MANUAL_REQUIRED` regardless of whether there is an HTTP link: the two
      // branches differed only in whether we could automate it, and we no
      // longer automate either. The link is still returned to the caller, so
      // the reader can finish it themselves in one click, or ask us to via
      // `requestBrowserUnsubscribe`.
      await prisma.subscription.update({
        where: { id: subscription.id },
        data: { unsubState: 'MANUAL_REQUIRED', unsubUpdatedAt: new Date() },
      });
    }
  }

  // Whatever the publisher did or didn't do, the user asked to stop receiving
  // this. Anything still ACTIVE would keep being picked up by the feed refresh,
  // so park it at PAUSED. Deliberately not UNSUBSCRIBED — that reads as "the
  // publisher accepted", which is the claim we can't make.
  await prisma.subscription.updateMany({
    where: { id: subscription.id, status: 'ACTIVE' },
    data: { status: 'PAUSED' },
  });

  // Record the cumulative saving for a paid cancellation (Task 6.3).
  // Best-effort: the unsubscribe already happened, so a ledger write failure
  // must not fail the request.
  try {
    await recordSubscriptionCancellationSaving({ prisma }, userId, subscription.id);
  } catch (err) {
    logger.warn({ err }, 'failed to record cancellation saving');
  }

  return { tier };
}
