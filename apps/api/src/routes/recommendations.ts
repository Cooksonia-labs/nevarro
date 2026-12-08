import type { PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync } from 'fastify';
import type { Config } from '../config.js';
import { FeedbackBody, ListRecommendationsQuery } from '../schemas/recommendations.js';
import { buildRecommendations, recordFeedback } from '../services/recommendations/hybrid-ranker.js';
import { NO_TRENDS, fetchTrendScores } from '../services/recommendations/trends.js';

export interface RecommendationsRoutesOptions {
  prisma: PrismaClient;
  /**
   * Optional so every existing caller (and test) keeps working unchanged. Without
   * it there is no trend signal and every candidate scores `trend: 0`, which is
   * the same feed as before this shipped.
   */
  config?: Config;
}

export function recommendationsRoutes(opts: RecommendationsRoutesOptions): FastifyPluginAsync {
  return async (app) => {
    app.get('/recommendations', async (request) => {
      const user = request.requireUser();
      const query = ListRecommendationsQuery.parse(request.query);
      // Best-effort and time-boxed: a slow or missing search service costs the
      // trend signal, never the feed. See `trends.ts`.
      const trends = opts.config ? await fetchTrendScores({ config: opts.config }) : NO_TRENDS;
      const items = await buildRecommendations({ ...opts, trends }, user.id, {
        limit: query.limit,
        onboarding: query.onboarding,
      });
      return { items };
    });

    app.post('/recommendations/feedback', async (request, reply) => {
      const user = request.requireUser();
      const body = FeedbackBody.parse(request.body);
      await recordFeedback(opts, user.id, body);
      return reply.status(204).send();
    });
  };
}
