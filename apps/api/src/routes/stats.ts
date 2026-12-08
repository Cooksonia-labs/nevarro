import type { PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync } from 'fastify';
import { getStats } from '../services/stats-service.js';

export interface StatsRoutesOptions {
  prisma: PrismaClient;
}

export function statsRoutes(opts: StatsRoutesOptions): FastifyPluginAsync {
  return async (app) => {
    app.get('/stats', async (request) => {
      const user = request.requireUser();
      return getStats(opts, user.id);
    });
  };
}
