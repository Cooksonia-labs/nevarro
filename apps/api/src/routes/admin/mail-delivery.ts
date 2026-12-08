import type { PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import {
  getEmailSendQueueCounts,
  getMailDeliveryEvidence,
  type MailDeliveryDeps,
} from '../../services/mail-delivery-evidence-service.js';

export interface AdminMailDeliveryRoutesOptions {
  prisma: PrismaClient;
  emailSendQueue?: object;
  transportConfigured: boolean;
  /**
   * Whether `POSTMARK_WEBHOOK_SECRET` is set. Threaded through so the response
   * can distinguish "no mail was delivered" from "nothing was recording
   * deliveries" — see the service docblock for the production measurement that
   * made these two indistinguishable.
   */
  eventWebhookConfigured: boolean;
}

function requireAdmin(request: FastifyRequest, reply: FastifyReply): { id: string } | null {
  const user = request.requireUser();
  if (!user.isAdmin) {
    reply.status(403).send({ error: 'Forbidden', message: 'Admin only' });
    return null;
  }
  return { id: user.id };
}

export function adminMailDeliveryRoutes(opts: AdminMailDeliveryRoutesOptions): FastifyPluginAsync {
  return async (app) => {
    /**
     * `GET /admin/mail-delivery` — did outbound mail actually ARRIVE.
     *
     * Sibling to `/admin/delivery-metrics`, which answers the INBOUND question
     * (did publishers deliver to readers). This one answers the outbound half,
     * which had no read path at all: `EmailEvent` recorded every Postmark
     * callback and nothing ever selected from it.
     *
     * The three signals come back separately on purpose — see the service for
     * why summing them destroys the answer. `?windowHours=` widens the event
     * window; a zero over 24h and a zero over 30 days mean different things.
     *
     * Counts and one message id, never an address. A delivery record names a
     * reader's email, so the shape here mirrors `/admin/delivery-metrics`:
     * enough to prove deliveries happened, nothing about who received them.
     * `messageId` is Postmark's own handle and is safe — it is the thing an
     * operator pastes into Postmark's Activity search.
     */
    app.get('/admin/mail-delivery', async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;

      const raw = Number((request.query as { windowHours?: string } | undefined)?.windowHours);
      // Clamp rather than reject: this is an operator tool and an out-of-range
      // number should still answer, with a stated window.
      const windowHours = Number.isFinite(raw) && raw > 0 ? Math.min(raw, 24 * 90) : 24;

      const deps: MailDeliveryDeps = {
        prisma: opts.prisma,
        ...(opts.emailSendQueue ? { emailSendQueue: opts.emailSendQueue } : {}),
        transportConfigured: opts.transportConfigured,
        eventWebhookConfigured: opts.eventWebhookConfigured,
      };

      const [evidence, queue] = await Promise.all([
        getMailDeliveryEvidence(deps, windowHours),
        getEmailSendQueueCounts(deps),
      ]);

      return {
        ...evidence,
        // `null` is meaningfully different from zeroes: it means the queue is
        // not wired in this process, not that it is empty.
        queue,
        transportConfigured: opts.transportConfigured,
      };
    });
  };
}
