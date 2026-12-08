import type { PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { getDeliveryMetrics } from '../../services/delivery-metrics-service.js';

export interface AdminDeliveryMetricsRoutesOptions {
  prisma: PrismaClient;
}

function requireAdmin(request: FastifyRequest, reply: FastifyReply): { id: string } | null {
  const user = request.requireUser();
  if (!user.isAdmin) {
    reply.status(403).send({ error: 'Forbidden', message: 'Admin only' });
    return null;
  }
  return { id: user.id };
}

export function adminDeliveryMetricsRoutes(
  opts: AdminDeliveryMetricsRoutesOptions,
): FastifyPluginAsync {
  return async (app) => {
    /**
     * `GET /admin/delivery-metrics` — four numbers answering "is publisher
     * delivery working", on demand, for anyone with admin.
     *
     * The response is **counts and one timestamp**. No subject, no sender name,
     * no address, no alias, no body — a personalized edition carries the
     * reader's name and a `List-Unsubscribe` link that is authority to change
     * their subscription with the publisher, so this endpoint reports that
     * deliveries exist without disclosing anything about them.
     */
    app.get('/admin/delivery-metrics', async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      return getDeliveryMetrics(opts);
    });
  };
}
