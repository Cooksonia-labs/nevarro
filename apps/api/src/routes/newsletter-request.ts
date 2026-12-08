import type { PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync } from 'fastify';
import { SubmitNewsletterRequestBody } from '../schemas/newsletter-request.js';
import { submitNewsletterRequest } from '../services/newsletter-request-service.js';

export interface NewsletterRequestRoutesOptions {
  prisma: PrismaClient;
}

/** User-facing: `POST /newsletter-requests` queues an uncarried-newsletter ask. */
export function newsletterRequestRoutes(opts: NewsletterRequestRoutesOptions): FastifyPluginAsync {
  return async (app) => {
    const deps = { prisma: opts.prisma };

    app.post('/newsletter-requests', async (request, reply) => {
      const user = request.requireUser();
      const body = SubmitNewsletterRequestBody.parse(request.body);
      const result = await submitNewsletterRequest(deps, user.id, body);
      return reply.status(201).send(result);
    });
  };
}
