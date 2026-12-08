import { Worker } from 'bullmq';
import { unsubscribePlaywright } from '../services/unsubscribe/playwright-unsub.js';
import { checkUnsubConfirmation } from '../services/unsubscribe/mailto-unsub.js';
import { UNSUB_CHECK_QUEUE, UNSUB_PLAYWRIGHT_QUEUE } from './queues.js';

/**
 * Tier-3 worker. Concurrency is pinned at 2 — each headless Chromium costs
 * ~300MB; do not raise this without a memory budget.
 *
 * @param {object} opts
 * @param {import('@prisma/client').PrismaClient} opts.prisma
 * @param {import('bullmq').ConnectionOptions} opts.connection
 * @param {{ info: Function, warn: Function, error: Function }} opts.logger
 * @param {() => Promise<*>} [opts.launchBrowser]
 * @returns {Worker}
 */
export function createUnsubPlaywrightWorker(opts) {
  const { connection, logger, prisma, launchBrowser } = opts;

  const worker = new Worker(
    UNSUB_PLAYWRIGHT_QUEUE,
    async (job) =>
      unsubscribePlaywright(
        { prisma, logger, ...(launchBrowser ? { launchBrowser } : {}) },
        job.data.subscriptionId,
      ),
    { connection, concurrency: 2 },
  );

  worker.on('failed', (job, err) => {
    logger.error(
      { jobId: job?.id, subscriptionId: job?.data?.subscriptionId, err: err.message },
      'playwright unsubscribe job failed',
    );
  });

  return worker;
}

/**
 * Delayed tier-2 confirmation worker: settles EMAIL_SENT subscriptions
 * (silence -> UNSUBSCRIBED, still-arriving -> MANUAL_REQUIRED).
 *
 * No `playwrightQueue`, on purpose. This worker used to escalate a
 * still-arriving sender to tier 3, which meant a headless browser was driven
 * at a publisher's site from a sweep running two days after the reader last
 * touched anything — the one escalation that could never be made opt-in,
 * because there is no request here to carry consent. Tier 3 is now reachable
 * only from `POST /subscriptions/:id/unsubscribe/finish`.
 *
 * @param {object} opts
 * @param {import('@prisma/client').PrismaClient} opts.prisma
 * @param {import('bullmq').ConnectionOptions} opts.connection
 * @param {{ info: Function, warn: Function, error: Function }} opts.logger
 * @returns {Worker}
 */
export function createUnsubCheckWorker(opts) {
  const { connection, logger, prisma } = opts;

  const worker = new Worker(
    UNSUB_CHECK_QUEUE,
    async (job) => checkUnsubConfirmation({ prisma, logger }, job.data),
    { connection, concurrency: 5 },
  );

  worker.on('failed', (job, err) => {
    logger.error(
      { jobId: job?.id, subscriptionId: job?.data?.subscriptionId, err: err.message },
      'unsubscribe confirmation check failed',
    );
  });

  return worker;
}
