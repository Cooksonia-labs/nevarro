import '../load-env.js'; // must be first: populate process.env from .env (dev)
import { pino } from 'pino';
import type { ConnectionOptions } from 'bullmq';
import { assertProductionReady, isInsightsConfigured, loadConfig } from '../config.js';
import { startWorkerHealthServer } from './health-server.js';
import { initObservability } from '../observability.js';
import { createPrismaClient } from '../db.js';
import { selectEmailTransport } from '../services/email-transport.js';
import { createR2Signer, ensureBucket } from '../services/r2.js';
import { IssueBodyState } from '@prisma/client';
import {
  createCfMatrixQueue,
  createDigestSendQueue,
  createEmailIngestionQueue,
  createEmailSendQueue,
  createFeedRefreshQueue,
  createInsightsQueue,
  createIssueHydrateQueue,
  issueHydrateJobId,
} from './queues.js';
import { createHydrateWorker } from './hydrate-worker.js';
import { sweepPendingHydration } from '../services/article-extract/hydrate-sweeper.js';
import { HYDRATE_RATELIMIT_PREFIX } from './domain-rate-limit.js';
import { createDigestWorker } from './digest-worker.js';
import { createInsightsWorker } from './insights-worker.js';
import { enrichIssueInIndex } from '../services/insights/enrich-index.js';
import { createCfMatrixWorker } from './cf-matrix-worker.js';
import { createFeedRefreshWorker } from './feed-refresh-worker.js';
import { createEmailSendWorker } from './email-send-worker.js';
import { createEmailIngestionWorker } from './email-ingestion-worker.js';
import { sweepStrandedInbound } from '../services/email/inbound-sweeper.js';
import { createUnsubCheckWorker, createUnsubPlaywrightWorker } from './unsubscribe-workers.js';
import { createSubscribeWorker } from './subscribe-workers.js';
import { createRedisDomainRateLimiter, type RedisLike } from './domain-rate-limit.js';
import { createSubscribeQueue } from './queues.js';
import { redisConnectionOptions } from './redis-connection.js';
import { notifyUserOfNewIssue } from '../services/web-push-service.js';
import { createIssueIndexHook } from '../services/typesense/index.js';
import { startMemoryReporter } from '../utils/memory-report.js';

/**
 * Worker process entry point. Run with:
 *
 *   pnpm --filter @nevarro/api worker
 *
 * The CF matrix is rebuilt on the schedule below; manual triggers go
 * through the queue too (worker stays the single point of truth).
 */
const CF_MATRIX_CRON = '15 3 * * *'; // 03:15 UTC nightly
const CF_MATRIX_SCHEDULER_KEY = 'cf-matrix-nightly';
// Every 6 hours, offset from the CF rebuild. New editions therefore land
// within ~6h of publication — "subscribe and it shows up the next morning".
const FEED_REFRESH_CRON = '45 */6 * * *';
const FEED_REFRESH_SCHEDULER_KEY = 'discovery-feed-refresh';
// Every 5 minutes. Send times are per-user with an arbitrary `sendMinute`, so
// the sweep has to tick finer than hourly or an 08:07 digest lands at 09:00.
const DIGEST_SEND_CRON = '*/5 * * * *';
const DIGEST_SEND_SCHEDULER_KEY = 'digest-send-sweep';
// Stranded inbound mail is invisible to the reader until this runs, so the
// interval is the worst-case delay on the product's core path. Five minutes
// costs a trivial indexed query against a table that is empty in the healthy
// case.
const INBOUND_SWEEP_INTERVAL_MS = 5 * 60 * 1000;
// Every 10 minutes. Slower than the inbound sweep because the thing it rescues
// is not invisible: a PENDING edition is readable and simply advertises no
// length. Each item is also an outbound request to a publisher, so a tighter
// tick would only pile work into the queue's delayed set behind the per-domain
// limiter.
const HYDRATION_SWEEP_INTERVAL_MS = 10 * 60 * 1000;

async function main(): Promise<void> {
  const config = loadConfig();
  // Both of these were on the API entrypoint only, and the worker is the wrong
  // process to leave unguarded and unwatched: it is what ingests inbound mail,
  // sends outbound mail and fires web push, and it runs Chromium.
  //
  // Without `assertProductionReady` it booted happily on the published
  // placeholder JWT_SECRET that the API refuses — so a half-configured deploy
  // looked healthy because the service that would have complained was the one
  // service not checking. Without `initObservability` every worker crash went
  // unreported while SENTRY_DSN was set and the API's errors flowed normally.
  assertProductionReady(config);
  initObservability(config);
  const logger = pino({
    name: 'nevarro-worker',
    level: config.NODE_ENV === 'production' ? 'info' : 'debug',
  });
  // Started before any queue is armed, answering 503 until they are. Railway
  // polls this before promoting the deployment, so a boot that throws or arms
  // nothing can no longer replace a working worker — see health-server.ts for
  // why `restartPolicyType: ON_FAILURE` does not provide that on its own.
  const health = startWorkerHealthServer({ port: config.PORT, logger });

  const prisma = createPrismaClient();

  // The worker is the process most worth watching: it runs Chromium at
  // concurrency 2 and rebuilds the CF matrix nightly, so its heap moves in ways
  // the API's never does.
  const stopMemoryReporter = startMemoryReporter(logger, config.MEMORY_REPORT_INTERVAL_MS);

  const connection: ConnectionOptions = redisConnectionOptions(config.REDIS_URL);

  const queue = createCfMatrixQueue(connection);
  await queue.upsertJobScheduler(
    CF_MATRIX_SCHEDULER_KEY,
    { pattern: CF_MATRIX_CRON, tz: 'UTC' },
    { data: { reason: 'cron' } },
  );
  logger.info({ cron: CF_MATRIX_CRON }, 'CF matrix scheduler armed');

  const worker = createCfMatrixWorker({ prisma, connection, logger });

  const emailTransport = selectEmailTransport(config, logger);
  const emailWorker = createEmailSendWorker({
    prisma,
    connection,
    logger,
    transport: emailTransport,
  });
  logger.info({ queue: 'email.send' }, 'email send worker armed');

  const r2Config = {
    accountId: config.R2_ACCOUNT_ID,
    accessKeyId: config.R2_ACCESS_KEY_ID,
    secretAccessKey: config.R2_SECRET_ACCESS_KEY,
    bucket: config.R2_BUCKET,
    endpoint: config.R2_ENDPOINT,
  };
  // Dev/MinIO: make sure the bucket exists before we upload issue bodies.
  if (config.R2_ENDPOINT) await ensureBucket(r2Config, { logger });
  const signer = createR2Signer(r2Config);

  // A new edition fires a push notification and gets indexed into Typesense.
  // The index hook is a no-op unless TYPESENSE_* is configured; both are
  // best-effort and never block ingestion.
  const indexIssueOnCreate = createIssueIndexHook({ prisma, config, signer, logger });
  const onIssueCreated = (userId: string, issueId: string) => {
    void indexIssueOnCreate(issueId);
    return notifyUserOfNewIssue({ prisma, config }, userId);
  };

  // Per-edition AI insight. Fired from `onIssueStored` (once per edition), not
  // `onIssueCreated` (once per recipient) — this costs a model call, so it must
  // scale with editions rather than with audience size.
  //
  // When insights are off the queue is never created, so no jobs accumulate
  // waiting for a key that may never arrive.
  const insightsEnabled = isInsightsConfigured(config);
  const insightsQueue = insightsEnabled ? createInsightsQueue(connection) : null;
  const insightsWorker = insightsEnabled
    ? createInsightsWorker({
        prisma,
        config,
        signer,
        connection,
        logger,
        onEnriched: (issueId, insight) =>
          void enrichIssueInIndex({ prisma, config, logger }, issueId, insight),
      })
    : null;
  logger.info(
    { queue: 'insights.generate', enabled: insightsEnabled },
    insightsEnabled ? 'insight worker armed' : 'insights disabled (INSIGHTS_ENABLED/API key)',
  );

  const enqueueInsight = (issueId: string): void => {
    // `jobId` makes a duplicate enqueue a no-op — the outermost of the three
    // idempotency layers guarding a paid call.
    //
    // The separator is a HYPHEN, not a colon. BullMQ rejects a custom job id
    // containing ':' unless it splits into exactly three parts (it reserves that
    // shape for repeatable jobs), so `insight:<issueId>` threw
    // "Custom Id cannot contain :" on every enqueue. INSIGHTS_ENABLED=true
    // looked armed and generated nothing, forever.
    //
    // `.catch()` is not decoration either, and the two fixes are independent.
    //
    // It used to say this process had no `unhandledRejection` handler, so a
    // Redis hiccup here would exit the worker and — with
    // `restartPolicyMaxRetries: 10` — crash-loop, taking email send, digests,
    // ingestion, unsubscribe and feed refresh down with it. **That is no longer
    // true:** the last-resort net at the bottom of this file logs and keeps
    // running, so the process survives either way.
    //
    // Keep the local catch anyway, for the reason that outlives the premise: it
    // is the only place that knows this rejection is *this* enqueue. The global
    // net gets a bare error with no issue id and no queue name. The colon bug is
    // exactly what a silent floating promise swallowed once already —
    // `INSIGHTS_ENABLED=true` looked armed and generated nothing, forever — and
    // a contextless log line at the process edge would not have named it either.
    void insightsQueue
      ?.add('insight', { issueId }, { jobId: `insight-${issueId}` })
      .catch((err: unknown) => {
        logger.warn({ err, issueId }, 'could not enqueue insight generation');
      });
  };

  /**
   * Per-edition AI insight, **held back until the edition is actually complete.**
   *
   * A feed item stored as `PENDING` is an excerpt — the article itself is still
   * out at `sourceUrl` waiting for the hydrate worker. Summarising it now would
   * hand the model a two-sentence blurb and store the result as the edition's
   * insight: thin but plausible output, never an error, and never revisited.
   * That is the same failure `followups/issue-summary-used-the-snippet.md`
   * closed one layer up (the summary route reading `snippet` instead of the
   * body), and it would have come straight back in through this door.
   *
   * The hydrate worker calls this again once the row resolves, so nothing is
   * dropped — it is deferred. `jobId: insight-<issueId>` keeps the second call
   * idempotent if this one ever did fire.
   */
  const onIssueStored = async (issueId: string): Promise<void> => {
    const issue = await prisma.newsletterIssue
      .findUnique({ where: { id: issueId }, select: { bodyState: true } })
      .catch(() => null);
    // A failed lookup falls through to enqueuing: a missing insight is worse
    // than one computed over a body that may turn out to be an excerpt.
    if (issue?.bodyState === IssueBodyState.PENDING) return;
    enqueueInsight(issueId);
  };

  const ingestionWorker = createEmailIngestionWorker({
    prisma,
    signer,
    connection,
    logger,
    proxyBase: config.API_PUBLIC_URL,
    ingestMode: config.INGEST_MODE,
    onIssueCreated,
    onIssueStored,
  });
  logger.info(
    { queue: 'email.ingest', ingestMode: config.INGEST_MODE },
    'email ingestion worker armed',
  );

  // Intake answers 200 even when the enqueue hop fails, so a Redis blip or a
  // worker restart can leave mail durably stored and never processed. Sweep for
  // it on an interval — a plain timer rather than a queue scheduler, because
  // the thing it recovers from is the queue itself being unavailable.
  const ingestionQueue = createEmailIngestionQueue(connection);
  const sweepOnce = async (): Promise<void> => {
    try {
      await sweepStrandedInbound({ prisma, queue: ingestionQueue, logger });
    } catch (err) {
      // Never let a sweep failure take the worker process down; the next tick
      // gets another go.
      logger.error({ err }, 'inbound sweeper failed');
    }
  };
  const sweeperTimer = setInterval(() => void sweepOnce(), INBOUND_SWEEP_INTERVAL_MS);
  // Don't hold the event loop open on this alone.
  sweeperTimer.unref();
  void sweepOnce();
  logger.info({ intervalMs: INBOUND_SWEEP_INTERVAL_MS }, 'inbound sweeper armed');

  /**
   * Article hydration: fetch the real post for an edition whose feed carried
   * only an excerpt.
   *
   * Armed unconditionally — unlike insights there is no credential to wait for,
   * and unlike subscribe there is no publisher account being created. This
   * fetches one public page a reader has already subscribed to, which is what
   * every feed reader does.
   *
   * The limiter uses its own key prefix so a burst of eight article fetches for
   * one publication cannot push that publication's *signup* attempt — the thing
   * a reader is actually waiting on — behind them.
   */
  const hydrateQueue = createIssueHydrateQueue(connection);
  const hydrateWorker = createHydrateWorker({
    prisma,
    signer,
    connection,
    logger,
    proxyBase: config.API_PUBLIC_URL,
    rateLimiter: createRedisDomainRateLimiter(
      hydrateQueue.client as unknown as Promise<RedisLike>,
      undefined,
      HYDRATE_RATELIMIT_PREFIX,
    ),
    // The insight + re-index deferred at seed time, now that the body is final.
    onResolved: onIssueStored,
  });
  logger.info({ queue: 'issue.hydrate', concurrency: 2 }, 'article hydration worker armed');

  /**
   * Drain the excerpt-only backlog.
   *
   * The worker only ever hears about editions someone enqueued, and `PENDING`
   * is reachable three ways that enqueue nothing: the migration backfilled
   * every pre-existing thin row, `onThinIssueStored` is best-effort and
   * swallows failures by design, and a publisher down through the whole retry
   * window leaves the row untouched on purpose. All three are silent — the row
   * renders honestly, it just never improves — so without this the backlog is
   * permanent unless a human remembers to run
   * `scripts/hydrate-thin-issues.ts`.
   *
   * Same shape and same answer as the inbound sweeper above.
   */
  const hydrationSweepOnce = async (): Promise<void> => {
    try {
      await sweepPendingHydration({ prisma, queue: hydrateQueue, logger });
    } catch (err) {
      logger.error({ err }, 'hydration sweeper failed');
    }
  };
  const hydrationSweeperTimer = setInterval(
    () => void hydrationSweepOnce(),
    HYDRATION_SWEEP_INTERVAL_MS,
  );
  hydrationSweeperTimer.unref();
  void hydrationSweepOnce();
  logger.info({ intervalMs: HYDRATION_SWEEP_INTERVAL_MS }, 'hydration sweeper armed');

  const onThinIssueStored = (issueId: string): void => {
    // Hyphenated job id — see `job-ids.ts`. Floating-promise-safe for the same
    // reason `enqueueInsight` is: this is the only place that knows the
    // rejection belongs to *this* issue's enqueue.
    void hydrateQueue
      .add('hydrate', { issueId }, { jobId: issueHydrateJobId(issueId) })
      .catch((err: unknown) => {
        // The row stays PENDING: no read time is claimed for it, and the
        // backfill sweep will find it. A lost enqueue degrades to "not yet
        // hydrated", never to "silently mislabelled".
        logger.warn({ err, issueId }, 'could not enqueue article hydration');
      });
  };

  const feedRefreshQueue = createFeedRefreshQueue(connection);
  await feedRefreshQueue.upsertJobScheduler(
    FEED_REFRESH_SCHEDULER_KEY,
    { pattern: FEED_REFRESH_CRON, tz: 'UTC' },
    { data: { reason: 'cron' } },
  );
  const feedRefreshWorker = createFeedRefreshWorker({
    prisma,
    connection,
    logger,
    signer,
    proxyBase: config.API_PUBLIC_URL,
    onIssueCreated,
    // RSS-derived editions get an insight too. This was missed when insights
    // shipped: only the inbound-email path was wired, so a reader whose
    // subscriptions came from discovery saw a permanently empty Intelligence
    // feed even with insights fully configured.
    onIssueStored,
    // Excerpt-only editions from the ongoing poll queue for hydration, exactly
    // like the ones seeded at subscribe time — both go through `persistSeedIssue`.
    onThinIssueStored,
  });
  logger.info({ queue: 'discovery.feed-refresh', cron: FEED_REFRESH_CRON }, 'feed refresh armed');

  // The digest: a complete preference UI, scheduler helper, content builders and
  // email template existed, and nothing ever sent one. This sweep is what makes
  // "Digest" in Settings mean something.
  const digestEmailQueue = createEmailSendQueue(connection);
  const digestSendQueue = createDigestSendQueue(connection);
  await digestSendQueue.upsertJobScheduler(
    DIGEST_SEND_SCHEDULER_KEY,
    { pattern: DIGEST_SEND_CRON, tz: 'UTC' },
    { data: { reason: 'cron' } },
  );
  const digestWorker = createDigestWorker({
    prisma,
    connection,
    logger,
    config,
    emailQueue: digestEmailQueue,
  });
  logger.info({ queue: 'digest.send', cron: DIGEST_SEND_CRON }, 'digest sweep armed');

  /**
   * One-click subscribe. The reader's tap enqueues; this owns the outcome.
   *
   * **No sweeper is armed here, deliberately.** The sweeper re-enqueues rows on
   * a timer, which means it would run the signup ladder against real
   * publishers with nobody watching and nobody having tapped anything. Every
   * job this worker processes traces back to an explicit tap, which is the
   * "never subscribe anyone without their explicit tap" limit expressed in
   * wiring rather than in a comment. Arming the sweeper is a separate decision
   * and needs its own review.
   *
   * The rate limiter borrows BullMQ's own Redis client: ioredis is not a direct
   * dependency of this package and reaching into a transitive one would be a
   * dependency in all but name.
   */
  const subscribeQueue = createSubscribeQueue(connection);
  const subscribeWorker = createSubscribeWorker({
    prisma,
    connection,
    logger,
    rateLimiter: createRedisDomainRateLimiter(
      subscribeQueue.client as unknown as Promise<RedisLike>,
    ),
  });
  logger.info(
    { queue: 'subscribe.provision', concurrency: 2, sweeper: 'not armed' },
    'subscribe worker armed (tap-driven only)',
  );

  // The playwright *worker* still runs — tier 3 is a real feature and someone
  // has to execute the consented attempts the API enqueues. What is gone is
  // this process also being able to *enqueue* them: `createUnsubCheckWorker`
  // no longer takes the queue, so nothing on the worker side can start a
  // browser run on its own.
  const playwrightWorker = createUnsubPlaywrightWorker({ prisma, connection, logger });
  const unsubCheckWorker = createUnsubCheckWorker({ prisma, connection, logger });
  logger.info(
    { queues: ['unsubscribe.playwright', 'unsubscribe.check'], concurrency: 2 },
    'unsubscribe workers armed',
  );

  // Every consumer is up. Only now does the health endpoint return 200, which
  // is the gate on this deployment replacing the one currently serving.
  health.markReady([
    'cf-matrix',
    'email.send',
    'email.ingest',
    'issue.hydrate',
    'discovery.feed-refresh',
    'digest.send',
    'subscribe.provision',
    'unsubscribe.playwright',
    'unsubscribe.check',
    ...(insightsWorker ? ['insights.generate'] : []),
  ]);

  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'shutting down worker');
    stopMemoryReporter();
    await health.close();
    clearInterval(sweeperTimer);
    clearInterval(hydrationSweeperTimer);
    await worker.close();
    await subscribeWorker.close();
    await emailWorker.close();
    await ingestionWorker.close();
    await ingestionQueue.close();
    await playwrightWorker.close();
    await unsubCheckWorker.close();
    await feedRefreshWorker.close();
    await feedRefreshQueue.close();
    await hydrateWorker.close();
    await hydrateQueue.close();
    await digestWorker.close();
    await digestSendQueue.close();
    await digestEmailQueue.close();
    await insightsWorker?.close();
    await insightsQueue?.close();
    await queue.close();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

// A last-resort net. `main().catch()` only covers boot; once the workers are
// armed the process is driven by callbacks, and a single unhandled rejection
// anywhere in them would otherwise take down every queue at once. Log and keep
// running — a background job failing is not a reason to stop processing mail.
process.on('unhandledRejection', (err) => {
  console.error('unhandled rejection in worker process', err);
});

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
