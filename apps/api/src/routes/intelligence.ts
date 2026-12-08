import type { FastifyPluginAsync } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { isInsightsConfigured, type Config } from '../config.js';
import {
  DEFAULT_WINDOW_HOURS,
  getInsightForIssue,
  InsightNotFoundError,
  listIntelligenceStories,
  type IntelligenceFeed,
} from '../services/insights/feed-service.js';

export interface IntelligenceRoutesOptions {
  prisma: PrismaClient;
  config: Config;
}

const ListIntelligenceQuery = z.object({
  limit: z.coerce.number().int().min(1).max(50).optional(),
  minImportance: z.coerce.number().int().min(0).max(10).optional(),
  since: z.coerce.date().optional(),
});

export function intelligenceRoutes(opts: IntelligenceRoutesOptions): FastifyPluginAsync {
  const deps = { prisma: opts.prisma };

  return async (app) => {
    /**
     * Today's intelligence, scoped to what the caller subscribes to.
     *
     * Returns **200 with `configured: false`** when the pipeline is off, rather
     * than 503. This backs a whole rail space: Stack Review's 503 is right for a
     * panel that should vanish, but a space that 503s renders as a broken page.
     * Ask's degraded mode is the closer precedent — the surface still works and
     * says honestly that there's nothing to show yet.
     */
    app.get('/intelligence', async (request): Promise<IntelligenceFeed> => {
      const user = request.requireUser();
      const query = ListIntelligenceQuery.parse(request.query);

      if (!isInsightsConfigured(opts.config)) {
        return { stories: [], items: [], configured: false, windowHours: DEFAULT_WINDOW_HOURS };
      }

      const stories = await listIntelligenceStories(deps, user.id, query);
      // The flat list mirrors the stories' leads rather than being fetched
      // twice — it exists only so a web bundle from before this change keeps
      // working during a deploy rollover.
      const items = stories.map((s) => s.lead);
      return { stories, items, configured: true, windowHours: DEFAULT_WINDOW_HOURS };
    });

    /**
     * One edition's insight. 503 when unconfigured, matching its sibling
     * `GET /issues/:id/summary` — this one is a detail fetched on demand, so a
     * caller wants to know the difference between "off" and "nothing found".
     */
    app.get('/issues/:id/insight', async (request, reply) => {
      const user = request.requireUser();
      const { id } = request.params as { id: string };

      if (!isInsightsConfigured(opts.config)) {
        return reply
          .status(503)
          .send({ error: 'ServiceUnavailable', message: 'Insights are not configured yet' });
      }

      try {
        return await getInsightForIssue(deps, user.id, id);
      } catch (err) {
        if (err instanceof InsightNotFoundError) {
          // Same 404 whether the edition doesn't exist, isn't the caller's, or
          // simply has no insight — none of those distinctions are theirs to see.
          return reply.status(404).send({ error: 'NotFound', message: 'Insight not found' });
        }
        throw err;
      }
    });
  };
}
