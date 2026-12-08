import { type ConnectionOptions, type Queue, Worker } from 'bullmq';
import type { Logger } from 'pino';
import type { PrismaClient } from '@prisma/client';
import {
  digestEmailSubject,
  renderDigestEmail,
  renderSavedDigestEmail,
  savedDigestEmailSubject,
} from '@nevarro/email';
import type { Config } from '../config.js';
import { isPostmarkConfigured } from '../config.js';
import { unsubscribeHeaders } from '../services/unsubscribe-token.js';
import { buildDigestProps, findDueDigests } from '../services/digest-service.js';
import { NO_TRENDS, fetchTrendScores } from '../services/recommendations/trends.js';
import { generateDigestSubject } from '../services/digest/subject-service.js';
import { buildSavedDigestProps, findDueSavedDigests } from '../services/saved-digest-service.js';
import { DIGEST_SEND_QUEUE, type DigestSendJobData, type EmailSendJobData } from './queues.js';

export interface DigestWorkerOptions {
  prisma: PrismaClient;
  connection: ConnectionOptions;
  logger: Logger;
  config: Config;
  /** The `email.send` queue — delivery, suppression and retries live there. */
  emailQueue: Queue<EmailSendJobData>;
  now?: () => Date;
}

export interface DigestSweepResult {
  due: number;
  queued: number;
  skippedEmpty: number;
}

/**
 * Sends the daily digest.
 *
 * The digest had a complete preference UI, a timezone-aware scheduler helper,
 * content builders and an email template — and nothing that ever sent one.
 * `digest-service.ts` was consumed by exactly one caller, the preview route. A
 * user could pick a time, pick their days, watch a live preview render, and
 * never receive anything.
 *
 * This is the sweep that closes it: every few minutes, ask who is owed a digest
 * and queue it. Two decisions worth keeping:
 *
 * - **It enqueues onto `email.send` rather than calling the transport.** That
 *   queue already owns suppression checks, hard-bounce handling and retries;
 *   duplicating any of that here would mean a digest ignoring a suppression the
 *   rest of the system respects.
 * - **It refuses to run at all when Postmark is not configured.** The transport
 *   falls back to a logging stub that resolves as if it sent, so sweeping
 *   without a token would mark every user's `lastSentAt` and silently consume
 *   the digest — the user's next real digest would then be a day late with the
 *   day's editions already marked as delivered. Skipping keeps the backlog
 *   intact until mail actually works.
 */
/**
 * One sweep, extracted from the BullMQ worker so it can be tested without
 * Redis.
 *
 * This is where the interesting behaviour lives — who is owed a digest, what
 * happens to an empty one, and whether a failure for one user takes down the
 * rest — and testing it through a real queue would have meant testing BullMQ
 * instead of any of that.
 */
export async function runDigestSweep(
  opts: Omit<DigestWorkerOptions, 'connection'>,
): Promise<DigestSweepResult> {
  const { prisma, logger, config, emailQueue } = opts;
  const now = opts.now ?? (() => new Date());

  if (!isPostmarkConfigured(config)) {
    logger.warn(
      'digest sweep skipped — no POSTMARK_SERVER_TOKEN, so a send would be a silent no-op',
    );
    return { due: 0, queued: 0, skippedEmpty: 0 };
  }

  const at = now();
  const due = await findDueDigests(prisma, at);
  let queued = 0;
  let skippedEmpty = 0;

  // Once for the whole batch, not once per reader: it is one HTTP call to the
  // search service for a map of category scores that is identical for everyone
  // in this sweep. Skipped entirely when nobody is due, so an idle 5-minute
  // tick stays free. Best-effort by construction — a timeout or a down service
  // degrades to `NO_TRENDS`, which scores zero, and never fails a send.
  const trends = due.length > 0 ? await fetchTrendScores({ config }) : NO_TRENDS;

  // Wall-clock this sweep has spent asking a model for subject lines. The
  // per-call deadline bounds one reader; the loop is sequential, so without a
  // batch bound the worst case is `dueUsers × DIGEST_SUBJECT_TIMEOUT_MS` and
  // grows with signups until digests start landing after their slot. Past the
  // budget the rest of the batch takes the deterministic subject, which is a
  // good subject — nobody waits because somebody earlier was slow.
  let subjectMsSpent = 0;
  let subjectsSkippedForBudget = 0;

  for (const entry of due) {
    try {
      const props = await buildDigestProps(
        {
          prisma,
          webOrigin: config.WEB_ORIGIN,
          apiOrigin: config.API_PUBLIC_URL,
          trends,
          now: () => at,
        },
        { id: entry.userId, email: entry.email, timezone: entry.timezone },
      );

      // An empty digest is spam. Skip the send but still advance `lastSentAt`,
      // or every subsequent sweep would rebuild the same empty digest for this
      // user until they happen to receive something.
      if (props.issues.length === 0) {
        skippedEmpty += 1;
      } else {
        // The subject is resolved *before* the render, not after, because the
        // preheader falls back to it when every edition arrived untitled —
        // render first and that digest would carry the model's subject on the
        // envelope and the deterministic one in its own preview text.
        //
        // Best-effort by contract: `generateDigestSubject` never throws and
        // returns null for a disabled flag, a missing credential, a timeout or
        // output the validator refused. A throw here would leave `lastSentAt`
        // unmoved and have the 5-minute cron retry this reader forever.
        //
        // A crash between the enqueue and the watermark advance re-runs this
        // and spends a second call, but `jobId` below makes the repeat enqueue
        // a no-op, so the first subject is the one that ships.
        let aiSubject: string | null = null;
        if (subjectMsSpent < config.DIGEST_SUBJECT_SWEEP_BUDGET_MS) {
          const startedAt = Date.now();
          aiSubject = await generateDigestSubject({ config, logger }, props);
          subjectMsSpent += Date.now() - startedAt;
        } else {
          subjectsSkippedForBudget += 1;
        }
        const subject = aiSubject ?? digestEmailSubject(props);
        const { html, text } = await renderDigestEmail({ ...props, subject });
        // RFC 8058. A digest is bulk mail, and Gmail/Yahoo have required
        // one-click unsubscribe from bulk senders since February 2024 — a
        // recipient who wants out and finds no working control reports spam
        // instead, which costs domain reputation for months.
        //
        // Null when `EMAIL_UNSUBSCRIBE_SECRET` is unset, in which case the mail
        // goes without the headers rather than carrying a link that 503s. That
        // pairing is enforced in `assertProductionReady`, so it cannot be null
        // in production alongside a Postmark token.
        const headers = unsubscribeHeaders(
          config.EMAIL_UNSUBSCRIBE_SECRET,
          config.API_PUBLIC_URL,
          entry.email,
        );
        await emailQueue.add(
          'digest',
          {
            to: entry.email,
            // The same string the body was rendered with, above. The fallback
            // is still `digestEmailSubject` from `@nevarro/email`, beside the
            // body it describes, like the weekly email's — inlining a subject
            // here is how it once came to say "Your reading digest" over a
            // heading reading "Your digest".
            subject,
            html,
            text,
            ...(headers ? { headers } : {}),
          },
          {
            // The enqueue and the `lastSentAt` advance below are two separate
            // awaits. A crash between them leaves the digest durably queued but
            // the watermark unmoved, so the next 5-minute sweep finds the same
            // user due and queues a second identical digest — and because the
            // loop is sequential, one mid-batch crash duplicates every user
            // already enqueued in that pass. A deterministic id makes the
            // repeat enqueue a no-op instead.
            //
            // Epoch millis, not an ISO string: BullMQ rejects a custom job id
            // containing `:` unless it splits into exactly three parts, and an
            // ISO timestamp has two. That exact mistake took down the inbound
            // and insights queues (30aa5cd, eec8514).
            jobId: `digest-${entry.userId}-${entry.dedupeKey}`,
          },
        );
        queued += 1;
      }

      await prisma.userDigestPreference.update({
        where: { userId: entry.userId },
        data: { lastSentAt: entry.dueAt },
      });
    } catch (err) {
      // One user's digest failing must not stop everyone else's. Their
      // `lastSentAt` is left alone, so the next sweep retries them.
      logger.error({ err, userId: entry.userId }, 'digest send failed for user');
    }
  }

  // `subjectMsSpent` and `subjectsSkippedForBudget` are logged because the
  // fallback is silent by design: a reader cannot tell a model subject from a
  // deterministic one, so without these the only signal that the feature has
  // stopped working is that the mail got a bit duller.
  logger.info(
    {
      due: due.length,
      queued,
      skippedEmpty,
      subjectMsSpent,
      subjectsSkippedForBudget,
      triggers: due.map((d) => d.trigger),
    },
    'digest sweep complete',
  );
  return { due: due.length, queued, skippedEmpty };
}

/**
 * Sends the weekly saved-issues email.
 *
 * A deliberate near-copy of `runDigestSweep` rather than a shared generic one.
 * The two sweeps agree on the parts that are load-bearing (Postmark gate, skip
 * the empty send but still advance the watermark, deterministic `jobId`,
 * per-user error isolation) and differ on the parts that matter (a different
 * builder, a different subject, a different watermark column). Folding them into
 * one parameterised sweep would hide those differences behind an options bag and
 * make the shared invariants harder to see, not easier — and the shared bits are
 * comments and four lines of control flow, not logic worth deduplicating.
 */
export async function runSavedDigestSweep(
  opts: Omit<DigestWorkerOptions, 'connection'>,
): Promise<DigestSweepResult> {
  const { prisma, logger, config, emailQueue } = opts;
  const now = opts.now ?? (() => new Date());

  if (!isPostmarkConfigured(config)) {
    logger.warn(
      'saved-issues sweep skipped — no POSTMARK_SERVER_TOKEN, so a send would be a silent no-op',
    );
    return { due: 0, queued: 0, skippedEmpty: 0 };
  }

  const at = now();
  const due = await findDueSavedDigests(prisma, at);
  let queued = 0;
  let skippedEmpty = 0;

  for (const entry of due) {
    try {
      const props = await buildSavedDigestProps(
        { prisma, webOrigin: config.WEB_ORIGIN, apiOrigin: config.API_PUBLIC_URL, now: () => at },
        { id: entry.userId, email: entry.email, timezone: entry.timezone },
      );

      // A week with nothing saved is the common case for most readers, and
      // "you saved nothing" is a scolding nobody subscribed to. Skip the send,
      // still advance the watermark — otherwise every sweep for the rest of the
      // week rebuilds the same empty email.
      if (props.issues.length === 0) {
        skippedEmpty += 1;
      } else {
        const { html, text } = await renderSavedDigestEmail(props);
        // Same RFC 8058 reasoning as the daily digest above: this is bulk mail,
        // and a recipient who can't find the off switch reports spam instead.
        const headers = unsubscribeHeaders(
          config.EMAIL_UNSUBSCRIBE_SECRET,
          config.API_PUBLIC_URL,
          entry.email,
        );
        await emailQueue.add(
          'saved-digest',
          {
            to: entry.email,
            subject: savedDigestEmailSubject(props.issues.length),
            html,
            text,
            ...(headers ? { headers } : {}),
          },
          {
            // Deterministic id for the same reason as the daily sweep — a crash
            // between this enqueue and the watermark advance below must not
            // double-send. Epoch millis, never an ISO string (BullMQ rejects a
            // job id whose `:` count isn't exactly two).
            jobId: `saved-digest-${entry.userId}-${entry.dueAt.getTime()}`,
          },
        );
        queued += 1;
      }

      await prisma.userDigestPreference.update({
        where: { userId: entry.userId },
        data: { savedWeeklyLastSentAt: entry.dueAt },
      });
    } catch (err) {
      // One reader's email failing must not stop everyone else's. Their
      // watermark is left alone, so the next sweep retries them.
      logger.error({ err, userId: entry.userId }, 'saved-issues digest failed for user');
    }
  }

  logger.info({ due: due.length, queued, skippedEmpty }, 'saved-issues sweep complete');
  return { due: due.length, queued, skippedEmpty };
}

/**
 * The BullMQ wrapper. All the behaviour is in the two sweeps above.
 *
 * Both run on the same 5-minute tick and the same queue rather than each getting
 * their own, because they answer the same question ("who is owed mail right
 * now?") against the same table, and a second queue would double the Redis
 * plumbing to buy nothing. The daily sweep is awaited first and its failure is
 * contained, so a broken daily digest can't stop the weekly one from going out.
 */
export function createDigestWorker(opts: DigestWorkerOptions): Worker<DigestSendJobData> {
  const { connection, logger } = opts;

  const worker = new Worker<DigestSendJobData, DigestSweepResult>(
    DIGEST_SEND_QUEUE,
    async () => {
      const [daily, saved] = await Promise.allSettled([
        runDigestSweep(opts),
        runSavedDigestSweep(opts),
      ]);
      if (daily.status === 'rejected') {
        logger.error({ err: daily.reason }, 'daily digest sweep failed');
      }
      if (saved.status === 'rejected') {
        logger.error({ err: saved.reason }, 'saved-issues sweep failed');
      }
      // The job result is the combined tally; the per-sweep numbers are already
      // in the logs above and in each sweep's own `sweep complete` line.
      const tally = (r: PromiseSettledResult<DigestSweepResult>): DigestSweepResult =>
        r.status === 'fulfilled' ? r.value : { due: 0, queued: 0, skippedEmpty: 0 };
      const a = tally(daily);
      const b = tally(saved);
      return {
        due: a.due + b.due,
        queued: a.queued + b.queued,
        skippedEmpty: a.skippedEmpty + b.skippedEmpty,
      };
    },
    { connection, concurrency: 1 },
  );

  worker.on('failed', (job, err) => {
    logger.error({ err, jobId: job?.id }, 'digest sweep failed');
  });

  return worker;
}
