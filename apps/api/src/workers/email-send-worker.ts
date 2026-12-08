import { type ConnectionOptions, Worker } from 'bullmq';
import type { Logger } from 'pino';
import type { PrismaClient } from '@prisma/client';
import { type EmailTransport, PostmarkSendError } from '../services/email-transport.js';
import { isSuppressed, suppress } from '../services/email-suppression.js';
import { EMAIL_SEND_QUEUE, type EmailSendJobData } from './queues.js';

export interface EmailSendWorkerOptions {
  prisma: PrismaClient;
  connection: ConnectionOptions;
  logger: Logger;
  transport: EmailTransport;
}

export interface EmailSendResult {
  skipped: boolean;
}

/**
 * Consumes the email.send queue. Checks the suppression list before handing
 * off to the transport, and treats Postmark "inactive recipient" as a
 * permanent failure — it suppresses the address and acks rather than burning
 * retry attempts. All other transport errors rethrow for BullMQ to retry.
 */
export function createEmailSendWorker(opts: EmailSendWorkerOptions): Worker<EmailSendJobData> {
  const { prisma, connection, logger, transport } = opts;

  const worker = new Worker<EmailSendJobData, EmailSendResult>(
    EMAIL_SEND_QUEUE,
    async (job) => {
      const { to, ...rest } = job.data;

      if (await isSuppressed({ prisma }, to)) {
        logger.warn({ jobId: job.id, to }, 'email suppressed — skipping send');
        return { skipped: true };
      }

      try {
        await transport.send({ to, ...rest });
      } catch (err) {
        if (err instanceof PostmarkSendError && err.isInactiveRecipient) {
          logger.warn(
            { jobId: job.id, to, errorCode: err.errorCode },
            'recipient inactive — suppressing, not retrying',
          );
          await suppress({ prisma }, { email: to, reason: 'HARD_BOUNCE', detail: err.message });
          return { skipped: true };
        }
        throw err;
      }

      // `selectEmailTransport` falls back to a logging stub that resolves
      // having sent nothing. Without this check the job completes green and
      // logs "email sent" for a message that never left the process — receipts,
      // welcome and share mail vanished silently whenever
      // `POSTMARK_SERVER_TOKEN` was unset. Only password reset checked it.
      if (!transport.delivers) {
        logger.warn(
          { jobId: job.id, to, subject: job.data.subject },
          'email NOT sent — no delivering transport configured',
        );
        return { skipped: true };
      }

      logger.info({ jobId: job.id, to, subject: job.data.subject }, 'email sent');
      return { skipped: false };
    },
    { connection, concurrency: 5 },
  );

  worker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err: err.message }, 'email send failed');
  });

  return worker;
}
