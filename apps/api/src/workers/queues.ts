import { Queue, QueueEvents, type ConnectionOptions } from 'bullmq';

// Re-exported so there is one definition; defined in a bullmq-free module so the
// API server does not load a queue library at boot to format a string.
export { subscribeJobId, issueHydrateJobId } from './job-ids.js';

export const CF_MATRIX_QUEUE = 'recs.cf-matrix';

export interface CfMatrixJobData {
  reason: 'cron' | 'manual';
}

/**
 * Nightly CF rebuild. Low volume, but BullMQ retains completed jobs forever
 * unless told otherwise — an unbounded structure in Redis with an obvious
 * ceiling available, and every other queue here already sets one.
 */
export function createCfMatrixQueue(connection: ConnectionOptions): Queue<CfMatrixJobData> {
  return new Queue<CfMatrixJobData>(CF_MATRIX_QUEUE, {
    connection,
    defaultJobOptions: { removeOnComplete: 1000, removeOnFail: 5000 },
  });
}

export function createCfMatrixQueueEvents(connection: ConnectionOptions): QueueEvents {
  return new QueueEvents(CF_MATRIX_QUEUE, { connection });
}

export const EMAIL_INGESTION_QUEUE = 'email.ingest';

export interface EmailIngestionJobData {
  rawInboundEmailId: string;
}

/**
 * Producer-side handle for inbound email processing. The webhook enqueues
 * one job per stored RawInboundEmail; the ingestion worker does the heavy
 * lifting (parse, classify, sanitize, store).
 */
export function createEmailIngestionQueue(
  connection: ConnectionOptions,
): Queue<EmailIngestionJobData> {
  return new Queue<EmailIngestionJobData>(EMAIL_INGESTION_QUEUE, {
    connection,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: 1000,
      removeOnFail: 5000,
    },
  });
}

export const INSIGHTS_QUEUE = 'insights.generate';

export interface InsightJobData {
  issueId: string;
}

/**
 * Producer-side handle for per-edition AI insights. One job per newly-created
 * edition (fired from `onIssueStored`, not the per-recipient `onIssueCreated`),
 * so cost scales with editions rather than with subscribers.
 *
 * Only two attempts, and a long backoff: a failed generation usually means the
 * model returned something unusable, and retrying that hard costs money without
 * changing the answer. `jobId: insight-<issueId>` on the producer side makes a
 * duplicate enqueue a no-op while the job is live or retained.
 */
export function createInsightsQueue(connection: ConnectionOptions): Queue<InsightJobData> {
  return new Queue<InsightJobData>(INSIGHTS_QUEUE, {
    connection,
    defaultJobOptions: {
      attempts: 2,
      backoff: { type: 'exponential', delay: 60_000 },
      removeOnComplete: 1000,
      removeOnFail: 5000,
    },
  });
}

export const UNSUB_PLAYWRIGHT_QUEUE = 'unsubscribe.playwright';
export const UNSUB_CHECK_QUEUE = 'unsubscribe.check';

export interface UnsubPlaywrightJobData {
  subscriptionId: string;
}

export interface UnsubCheckJobData {
  subscriptionId: string;
  /** ISO timestamp of the tier-2 mailto send this check confirms. */
  emailSentAt: string;
}

/** Tier-3 headless-browser unsubscribe jobs. Worker concurrency stays at 2. */
export function createUnsubPlaywrightQueue(
  connection: ConnectionOptions,
): Queue<UnsubPlaywrightJobData> {
  return new Queue<UnsubPlaywrightJobData>(UNSUB_PLAYWRIGHT_QUEUE, {
    connection,
    defaultJobOptions: {
      attempts: 2,
      backoff: { type: 'exponential', delay: 30_000 },
      removeOnComplete: 1000,
      removeOnFail: 5000,
    },
  });
}

/** Delayed tier-2 confirmation checks (did issues keep arriving?). */
export function createUnsubCheckQueue(connection: ConnectionOptions): Queue<UnsubCheckJobData> {
  return new Queue<UnsubCheckJobData>(UNSUB_CHECK_QUEUE, {
    connection,
    defaultJobOptions: { removeOnComplete: 1000, removeOnFail: 5000 },
  });
}

export const EMAIL_SEND_QUEUE = 'email.send';

/** A single outbound message. Mirrors the sendable fields of EmailMessage. */
export interface EmailSendJobData {
  to: string;
  subject: string;
  html: string;
  text?: string;
  from?: string;
  replyTo?: string;
  headers?: Record<string, string>;
  metadata?: Record<string, string>;
}

/**
 * Producer-side handle for queuing outbound mail. Retries transient failures
 * with exponential backoff (the worker swallows permanent ones like inactive
 * recipients so they don't burn attempts).
 */
export function createEmailSendQueue(connection: ConnectionOptions): Queue<EmailSendJobData> {
  return new Queue<EmailSendJobData>(EMAIL_SEND_QUEUE, {
    connection,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: 1000,
      removeOnFail: 5000,
    },
  });
}

export const FEED_REFRESH_QUEUE = 'discovery.feed-refresh';

export interface FeedRefreshJobData {
  reason: 'cron' | 'manual';
}

/**
 * Recurring re-poll of discovery-subscribed newsletters' public feeds so new
 * editions arrive without any user action ("subscribe → it shows up the next
 * morning"). Scheduled by the worker entrypoint.
 */
export function createFeedRefreshQueue(connection: ConnectionOptions): Queue<FeedRefreshJobData> {
  return new Queue<FeedRefreshJobData>(FEED_REFRESH_QUEUE, {
    connection,
    defaultJobOptions: { removeOnComplete: 1000, removeOnFail: 5000 },
  });
}

export const SUBSCRIBE_QUEUE = 'subscribe.provision';

export interface SubscribeJobData {
  subscriptionId: string;
  /** Denormalised so the worker can rate-limit before loading anything. */
  domain: string;
}

/**
 * One-click subscribe. The reader's tap enqueues one of these and returns; the
 * worker owns the outcome from there, including every retry.
 *
 * `attempts: 4` with a 60s exponential base gives roughly 1m / 2m / 4m of
 * spacing. Deliberately slower and longer than the other queues: what this
 * retries is a request to somebody else's server, so a failure is most often
 * their rate limiter or a transient block, and hammering it is both rude and
 * counterproductive. Four attempts over ~7 minutes, then the row lands in a
 * state the sweeper can re-derive hours later.
 *
 * Retained failures matter more here than anywhere else — a failed signup is
 * the input to Task 7's rung re-classification — so `removeOnFail` is raised.
 */
export function createSubscribeQueue(
  connection: ConnectionOptions,
  /**
   * BullMQ key prefix. Production leaves it at the default; the integration
   * test sets a per-checkout one so a run cannot collide with a dev worker on
   * the same Redis, or with another worktree's run. Hard-coding a shared
   * resource is how two checkouts end up eating each other's jobs and it looks
   * like an application bug.
   */
  prefix?: string,
): Queue<SubscribeJobData> {
  return new Queue<SubscribeJobData>(SUBSCRIBE_QUEUE, {
    connection,
    ...(prefix ? { prefix } : {}),
    defaultJobOptions: {
      attempts: 4,
      backoff: { type: 'exponential', delay: 60_000 },
      removeOnComplete: 1000,
      removeOnFail: 20_000,
    },
  });
}

export const ISSUE_HYDRATE_QUEUE = 'issue.hydrate';

export interface IssueHydrateJobData {
  issueId: string;
}

/**
 * Fetch the real article for an edition whose feed only carried an excerpt.
 *
 * Off the request path deliberately. Subscribing seeds up to `MAX_SEED_ISSUES`
 * (8) items, and eight publisher-page fetches inline would add tens of seconds
 * to what is meant to feel like a tap.
 *
 * `attempts: 2` with a 5-minute base, matching the reasoning on
 * `subscribe.provision`: what this retries is a request to somebody else's
 * server, so a failure is most often their rate limiter or a transient block,
 * and hammering it is both rude and counterproductive. Two attempts, then the
 * row settles at `EXCERPT_ONLY` — an honest resting state, not a lost job.
 *
 * `jobId: hydrate-<issueId>` on the producer side makes a duplicate enqueue a
 * no-op while the job is live or retained. **Hyphens, not colons** — see
 * `job-ids.ts`: BullMQ rejects a custom job id containing ':' unless it splits
 * into exactly three parts, and `insight:<issueId>` threw on every enqueue once
 * already and made a whole feature silently do nothing.
 */
export function createIssueHydrateQueue(connection: ConnectionOptions): Queue<IssueHydrateJobData> {
  return new Queue<IssueHydrateJobData>(ISSUE_HYDRATE_QUEUE, {
    connection,
    defaultJobOptions: {
      attempts: 2,
      backoff: { type: 'exponential', delay: 300_000 },
      removeOnComplete: 1000,
      removeOnFail: 5000,
    },
  });
}

export const DIGEST_SEND_QUEUE = 'digest.send';

export interface DigestSendJobData {
  reason: 'cron' | 'manual';
}

/**
 * Recurring sweep for users owed a daily digest.
 *
 * A sweep rather than a job-per-user-per-day because send times are per-user
 * and per-timezone: scheduling one future job each would mean rescheduling on
 * every preference change, and a missed window would be lost. Sweeping asks the
 * cheaper question — "who is owed one right now?" — and is naturally
 * self-healing after downtime.
 */
export function createDigestSendQueue(connection: ConnectionOptions): Queue<DigestSendJobData> {
  return new Queue<DigestSendJobData>(DIGEST_SEND_QUEUE, {
    connection,
    defaultJobOptions: { removeOnComplete: 1000, removeOnFail: 5000 },
  });
}
