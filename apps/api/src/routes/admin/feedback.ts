import type { PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { UpdateFeedbackBody } from '../../schemas/feedback.js';
import {
  FeedbackNotFoundError,
  listFeedback,
  updateFeedback,
} from '../../services/feedback-service.js';

export interface AdminFeedbackRoutesOptions {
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

/**
 * Admin review of product feedback: list submissions, mark them handled, and
 * publish the status + reply the submitter reads back in Settings → Feedback.
 */
export function adminFeedbackRoutes(opts: AdminFeedbackRoutesOptions): FastifyPluginAsync {
  return async (app) => {
    const deps = { prisma: opts.prisma };

    app.get('/admin/feedback', async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      const items = await listFeedback(deps);
      return { items };
    });

    app.patch('/admin/feedback/:id', async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      const { id } = request.params as { id: string };
      const body = UpdateFeedbackBody.parse(request.body);
      try {
        await updateFeedback(deps, id, body);
        return reply.status(204).send();
      } catch (err) {
        if (err instanceof FeedbackNotFoundError) {
          return reply.status(404).send({ error: 'NotFound', message: 'Feedback not found' });
        }
        throw err;
      }
    });
  };
}
