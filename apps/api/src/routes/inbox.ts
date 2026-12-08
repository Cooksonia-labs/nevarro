import type { PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync } from 'fastify';
import { InboxPickFeedbackBody, InboxSuggestionsQuery } from '../schemas/inbox.js';
import { getSuggestions, getTopPick, recordTopPickFeedback } from '../services/taste-service.js';

export interface InboxRoutesOptions {
  prisma: PrismaClient;
}

/**
 * The inbox taste agent. `GET /inbox/top-pick` returns the single unread issue
 * the user is most likely to want (or null); `GET /inbox/suggestions` returns
 * the browsable ranked list; the feedback route teaches both.
 */
export function inboxRoutes(opts: InboxRoutesOptions): FastifyPluginAsync {
  return async (app) => {
    const deps = { prisma: opts.prisma };

    app.get('/inbox/top-pick', async (request) => {
      const user = request.requireUser();
      return getTopPick(deps, user.id);
    });

    app.get('/inbox/suggestions', async (request) => {
      const user = request.requireUser();
      const { limit } = InboxSuggestionsQuery.parse(request.query);
      return getSuggestions(deps, user.id, limit);
    });

    app.post('/inbox/top-pick/feedback', async (request, reply) => {
      const user = request.requireUser();
      const body = InboxPickFeedbackBody.parse(request.body);
      await recordTopPickFeedback(deps, user.id, body.issueId, body.verdict);
      return reply.status(204).send();
    });
  };
}
