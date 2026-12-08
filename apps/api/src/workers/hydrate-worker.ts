/**
 * Consumes `issue.hydrate`: fetch the real article for an edition whose feed
 * carried only an excerpt.
 *
 * Thin by design — every decision lives in
 * `services/article-extract/hydrate-service.ts`, and this file owns only the
 * BullMQ concerns: per-domain politeness, concurrency, and the failure log.
 */

import { DelayedError, Worker, type ConnectionOptions, type Job } from 'bullmq';
import type { PrismaClient } from '@prisma/client';
import type { Logger } from 'pino';
import { ISSUE_HYDRATE_QUEUE, type IssueHydrateJobData } from './queues.js';
import { unlimitedDomainRateLimiter, type DomainRateLimiter } from './domain-rate-limit.js';
import { hydrateIssue, type HydrateDeps } from '../services/article-extract/hydrate-service.js';

export interface HydrateWorkerOptions extends HydrateDeps {
  prisma: PrismaClient;
  connection: ConnectionOptions;
  logger: Logger;
  rateLimiter?: DomainRateLimiter;
  /**
   * Fired once the row reaches a terminal `bodyState`. This is where the
   * downstream work that was deliberately *held back* at seed time happens —
   * the AI insight and the search re-index.
   *
   * Both are computed from the body, and at seed time the body was an excerpt.
   * Firing them then would have produced an insight summarising two sentences
   * and a Typesense document carrying the excerpt's text and read time, neither
   * of which is ever recomputed. Fires for `excerpt-only` too: that is a
   * resolved edition, just a short one.
   */
  onResolved?: (issueId: string) => void | Promise<void>;
}

/**
 * Two at a time. This is somebody else's server on the other end and the work
 * is not latency-critical — nobody is watching a spinner. The per-domain
 * limiter below is the real politeness control; concurrency just bounds how
 * much Chromium-free JSDOM parsing runs at once, which is the actual local cost.
 */
const CONCURRENCY = 2;

/** Host of the URL we're about to fetch, for the per-domain limiter. */
function hostOf(sourceUrl: string | null): string | null {
  if (!sourceUrl) return null;
  try {
    return new URL(sourceUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function createHydrateWorker(opts: HydrateWorkerOptions): Worker<IssueHydrateJobData> {
  const { connection, logger, rateLimiter, onResolved, ...deps } = opts;
  const limiter = rateLimiter ?? unlimitedDomainRateLimiter;

  const worker = new Worker<IssueHydrateJobData>(
    ISSUE_HYDRATE_QUEUE,
    async (job: Job<IssueHydrateJobData>) => {
      const { issueId } = job.data;

      // Rate-limit on the domain we are about to contact, which means reading
      // the row before doing anything else. Cheap (indexed PK) and it is the
      // only way to know the host — the job carries an issue id, not a URL,
      // because a URL in the payload can go stale against the row.
      const issue = await deps.prisma.newsletterIssue.findUnique({
        where: { id: issueId },
        select: { sourceUrl: true },
      });
      const host = hostOf(issue?.sourceUrl ?? null);

      if (host) {
        const waitMs = await limiter.reserve(host);
        if (waitMs > 0) {
          // Re-queue rather than sleep: a worker thread parked in a timer is a
          // worker thread not fetching the other publisher. `moveToDelayed`
          // does not consume an attempt.
          await job.moveToDelayed(Date.now() + waitMs, job.token);
          throw new DelayedError();
        }
      }

      const outcome = await hydrateIssue(deps, issueId);
      logger.info({ jobId: job.id, ...outcome }, 'issue hydration finished');

      // 'skipped' means the row was already resolved (or gone), so downstream
      // work either already ran or has nothing to run against.
      if (onResolved && outcome.status !== 'skipped') {
        try {
          await onResolved(issueId);
        } catch (err) {
          // Best-effort. An insight or a re-index failing must not fail — and
          // therefore retry — a fetch that already succeeded, because the retry
          // would re-fetch the publisher's page for work that is already done.
          logger.warn({ issueId, err }, 'post-hydration hook failed');
        }
      }
      return outcome;
    },
    { connection, concurrency: CONCURRENCY, lockDuration: 2 * 60 * 1000 },
  );

  worker.on('failed', (job, err) => {
    // A DelayedError is the rate limiter working, not a failure. BullMQ still
    // routes it here, and logging it as an error would make a healthy backlog
    // look like an outage.
    if (err instanceof DelayedError || err.name === 'DelayedError') return;
    logger.error(
      { jobId: job?.id, issueId: job?.data.issueId, err: err.message },
      'hydration failed',
    );
  });

  return worker;
}
