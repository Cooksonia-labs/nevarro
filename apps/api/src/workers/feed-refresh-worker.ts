import { type ConnectionOptions, Worker } from 'bullmq';
import type { Logger } from 'pino';
import type { PrismaClient } from '@prisma/client';
import type { SignedUrlSigner } from '../services/r2.js';
import type { DnsLookup } from '../services/url-guard.js';
import {
  DISCOVERY_SENDER_HOST,
  refreshFeedForSender,
} from '../services/newsletter-seed-service.js';
import { supersededUserIdsForSender } from '../services/subscriptions/publisher-supersedes.js';
import { FEED_REFRESH_QUEUE, type FeedRefreshJobData } from './queues.js';

export interface FeedRefreshWorkerOptions {
  prisma: PrismaClient;
  connection: ConnectionOptions;
  logger: Logger;
  signer: SignedUrlSigner;
  /** Absolute base for /proxy/image rewrites; '' keeps them relative. */
  proxyBase?: string;
  /** Best-effort per-recipient "new edition" push; failures never fail the run. */
  onIssueCreated?: (userId: string, issueId: string) => void | Promise<void>;
  /**
   * Best-effort **per-edition** hook — the AI insight. Fires once per new
   * edition, unlike the per-recipient `onIssueCreated`: an insight is a property
   * of the edition, so firing it per subscriber would generate (and bill for)
   * the same summary once per reader.
   */
  onIssueStored?: (issueId: string) => void | Promise<void>;
  /**
   * Fired for an edition stored as `PENDING` — the feed gave an excerpt and the
   * article is still at `sourceUrl`. Wired to the `issue.hydrate` queue.
   */
  onThinIssueStored?: (issueId: string) => void | Promise<void>;
  /** Test overrides threaded through to the feed fetcher. */
  fetchImpl?: typeof fetch;
  dnsLookup?: DnsLookup;
}

export interface FeedRefreshRunResult {
  senders: number;
  created: number;
}

/**
 * The ongoing-delivery half of discovery subscriptions: every run re-polls
 * the public feed of each discovery sender that still has an active
 * subscriber and materializes any new editions into subscribers' inboxes,
 * exactly like the subscribe-time seeding (same sanitize + dedupe path).
 * One bad feed never sinks the run.
 */
export async function runFeedRefresh(
  opts: Omit<FeedRefreshWorkerOptions, 'connection'>,
): Promise<FeedRefreshRunResult> {
  const { prisma, logger } = opts;

  const senders = await prisma.newsletterSender.findMany({
    where: {
      fromEmail: { endsWith: `@${DISCOVERY_SENDER_HOST}` },
      // Only readers the feed is still the best source for. Once a reader's
      // subscription reaches `PUBLISHER` the publisher mails them the full
      // edition directly, and continuing to poll RSS would seed a second,
      // thinner copy of the same edition into their inbox.
      //
      // Per-subscription, not per-sender: one publication can have one reader on
      // PUBLISHER and another still on RSS, and the second reader must keep
      // getting editions. So a sender stays in the run while *any* active
      // subscription is not yet PUBLISHER.
      //
      // `deliverySource` is non-nullable (defaults to UNKNOWN), so `not` does not
      // silently drop NULL rows here the way it did for the nullable
      // `authVerdict` in the inbound sweeper.
      subscriptions: { some: { status: 'ACTIVE', deliverySource: { not: 'PUBLISHER' } } },
    },
    // The registry remembers the feed URL that parsed at subscribe time. Prefer
    // it: `deriveFeedUrls` only guesses the conventional paths, so without this
    // a publication whose feed lives elsewhere silently never refreshes.
    select: { id: true, domain: true, fromName: true, source: { select: { rssUrl: true } } },
  });

  let totalCreated = 0;
  for (const sender of senders) {
    try {
      const created = await refreshFeedForSender(
        {
          prisma,
          signer: opts.signer,
          ...(opts.proxyBase !== undefined ? { proxyBase: opts.proxyBase } : {}),
          ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
          ...(opts.dnsLookup ? { dnsLookup: opts.dnsLookup } : {}),
          ...(opts.onThinIssueStored ? { onThinIssueStored: opts.onThinIssueStored } : {}),
        },
        { senderId: sender.id, domain: sender.domain, feedUrl: sender.source?.rssUrl ?? null },
      );
      if (created.length === 0) continue;
      totalCreated += created.length;

      // Who on this discovery sender should still be told about a feed edition.
      //
      // Two exclusions, and the second is the one that actually fires. The
      // `deliverySource` test catches a subscription that itself reached
      // PUBLISHER. But in the real flow the discovery row stays RSS and a
      // *separate* subscription on the publisher's real sender is the one
      // promoted — so `supersededUserIdsForSender` is what recognises "this
      // reader already gets this publication by email".
      const candidates = await prisma.subscription.findMany({
        where: { senderId: sender.id, status: 'ACTIVE', deliverySource: { not: 'PUBLISHER' } },
        select: { id: true, userId: true, sourceId: true },
      });
      const supersededUsers = await supersededUserIdsForSender({ prisma }, candidates);
      const stillOnFeed = candidates.filter((c) => !supersededUsers.has(c.userId));

      const newest = await prisma.newsletterIssue.findFirst({
        where: { senderId: sender.id },
        orderBy: { receivedAt: 'desc' },
        select: { receivedAt: true },
      });
      if (newest && stillOnFeed.length > 0) {
        // A reader who did not receive this feed edition must not have their
        // freshness advanced by it — `lastIssueAt` would claim a delivery that
        // never reached them and mask a publisher that has gone quiet.
        await prisma.subscription.updateMany({
          where: { id: { in: stillOnFeed.map((s) => s.id) } },
          data: { lastIssueAt: newest.receivedAt },
        });
      }

      // Once per edition, before the per-recipient fan-out below. Not gated on
      // `stillOnFeed`: the edition is stored and readable either way, and the
      // Intelligence feed reads stored editions, not push recipients.
      if (opts.onIssueStored) {
        for (const issueId of created) {
          try {
            await opts.onIssueStored(issueId);
          } catch {
            // best-effort; an insight never fails the refresh run
          }
        }
      }

      if (opts.onIssueCreated) {
        // And no push for an edition this reader is getting by email anyway —
        // that is the duplicate arriving twice, the second time as a buzz.
        const subs = stillOnFeed;
        for (const issueId of created) {
          for (const sub of subs) {
            try {
              await opts.onIssueCreated(sub.userId, issueId);
            } catch {
              // best-effort notification; never fail the run
            }
          }
        }
      }

      logger.info(
        { senderId: sender.id, sender: sender.fromName, created: created.length },
        'feed refresh delivered new editions',
      );
    } catch (err) {
      logger.warn({ senderId: sender.id, err }, 'feed refresh failed for sender');
    }
  }

  return { senders: senders.length, created: totalCreated };
}

export function createFeedRefreshWorker(
  opts: FeedRefreshWorkerOptions,
): Worker<FeedRefreshJobData> {
  const { connection, logger, ...runOpts } = opts;
  const worker = new Worker<FeedRefreshJobData>(
    FEED_REFRESH_QUEUE,
    async (job) => {
      logger.info({ jobId: job.id, reason: job.data.reason }, 'refreshing discovery feeds');
      const result = await runFeedRefresh({ ...runOpts, logger });
      logger.info(result, 'feed refresh complete');
      return result;
    },
    {
      connection,
      concurrency: 1,
      lockDuration: 10 * 60 * 1000,
    },
  );

  worker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err: err.message }, 'feed refresh run failed');
  });

  return worker;
}
