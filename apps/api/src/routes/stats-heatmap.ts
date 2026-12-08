import type { PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config.js';
import { requirePlan } from '../core/plan-guard.js';
import { getReadingHeatmap } from '../services/heatmap-service.js';

const HeatmapQuery = z.object({
  range: z.enum(['7d', '30d', '90d', '12mo']).default('30d'),
});

export interface StatsHeatmapRoutesOptions {
  prisma: PrismaClient;
  config: Config;
}

export function statsHeatmapRoutes(opts: StatsHeatmapRoutesOptions): FastifyPluginAsync {
  return async (app) => {
    // Pro tier: the reading heatmap is a paid row on the pricing matrix.
    // No-op until PLAN_ENFORCEMENT is on.
    app.get(
      '/stats/heatmap',
      { preHandler: [requirePlan(opts.config, 'PAID')] },
      async (request) => {
        const user = request.requireUser();
        const query = HeatmapQuery.parse(request.query);
        return getReadingHeatmap(opts, user.id, query.range);
      },
    );
  };
}
