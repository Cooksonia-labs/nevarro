import type { PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { SetNewsletterRequestHandledBody } from '../../schemas/newsletter-request.js';
import {
  NewsletterRequestNotFoundError,
  listNewsletterRequests,
  setNewsletterRequestHandled,
} from '../../services/newsletter-request-service.js';

export interface AdminNewsletterRequestRoutesOptions {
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

/** Admin review of the newsletter-request queue: list and mark handled. */
export function adminNewsletterRequestRoutes(
  opts: AdminNewsletterRequestRoutesOptions,
): FastifyPluginAsync {
  return async (app) => {
    const deps = { prisma: opts.prisma };

    app.get('/admin/newsletter-requests', async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      const items = await listNewsletterRequests(deps);
      return { items };
    });

    app.patch('/admin/newsletter-requests/:id', async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      const { id } = request.params as { id: string };
      const body = SetNewsletterRequestHandledBody.parse(request.body);
      try {
        await setNewsletterRequestHandled(deps, id, body.handled);
        return reply.status(204).send();
      } catch (err) {
        if (err instanceof NewsletterRequestNotFoundError) {
          return reply.status(404).send({ error: 'NotFound', message: 'Request not found' });
        }
        throw err;
      }
    });
  };
}
