import type { PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync } from 'fastify';
import { SubmitFeedbackBody } from '../schemas/feedback.js';
import { sendFeedbackEmail } from '../services/feedback-email.js';
import type { EmailTransport } from '../services/email-transport.js';
import { submitFeedback } from '../services/feedback-service.js';

export interface FeedbackRoutesOptions {
  prisma: PrismaClient;
  emailTransport: EmailTransport;
  /** From address for the forwarded notification (config.EMAIL_FROM_ADDRESS). */
  fromAddress: string;
  /**
   * Private inbox submissions are forwarded to. Undefined until the address is
   * configured, in which case nothing is sent and the row is the only record.
   */
  inboxAddress?: string | undefined;
}

/**
 * User-facing product feedback. `POST /feedback` stores a submission and
 * forwards it to the private feedback inbox.
 *
 * There is deliberately **no read side**: feedback is a private channel, not a
 * tracker. Submitters don't get a status/reply loop, so the product never owes
 * anyone a published roadmap. Triage lives at `/admin/feedback`.
 */
export function feedbackRoutes(opts: FeedbackRoutesOptions): FastifyPluginAsync {
  return async (app) => {
    const deps = { prisma: opts.prisma };

    app.post('/feedback', async (request, reply) => {
      const user = request.requireUser();
      const body = SubmitFeedbackBody.parse(request.body);
      const result = await submitFeedback(deps, user.id, body);

      // Best-effort forward. The row above is the source of truth, so a dead or
      // unconfigured mail path must never turn a stored submission into a 500 —
      // the user would retry and we'd collect duplicates of something we already
      // have. Failures are logged and swallowed.
      if (opts.inboxAddress) {
        try {
          await sendFeedbackEmail(
            {
              transport: opts.emailTransport,
              fromAddress: opts.fromAddress,
              inboxAddress: opts.inboxAddress,
            },
            {
              category: body.category,
              message: body.message,
              submitterEmail: user.email,
              submitterId: user.id,
              createdAt: result.createdAt,
            },
          );
        } catch (err) {
          request.log.error(
            { err, feedbackId: result.id },
            'failed to forward product feedback to the private inbox',
          );
        }
      }

      return reply.status(201).send({ id: result.id });
    });
  };
}
