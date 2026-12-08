import { AlternativeOutcome, type PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync } from 'fastify';
import type { Config } from '../config.js';
import { requirePlan } from '../core/plan-guard.js';
import {
  AlternativeOutcomeBody,
  ListAlternativesQuery,
  SwapAlternativeBody,
} from '../schemas/alternatives.js';
import {
  executeSwap,
  getAlternativesForSender,
  recordDialogOutcome,
} from '../services/recommendations/alternatives.js';

export interface AlternativesRoutesOptions {
  prisma: PrismaClient;
  config: Config;
}

export function alternativesRoutes(opts: AlternativesRoutesOptions): FastifyPluginAsync {
  return async (app) => {
    // Pro tier: "Cancel candidates + alternatives" is a paid row. Only the
    // lookup is gated — /swap and /outcome below stay open so a dialog already
    // on screen can't half-fail. No-op until PLAN_ENFORCEMENT is on.
    app.get(
      '/alternatives',
      { preHandler: [requirePlan(opts.config, 'PAID')] },
      async (request, reply) => {
        const user = request.requireUser();
        const query = ListAlternativesQuery.parse(request.query);
        const result = await getAlternativesForSender(opts, user.id, query.fromSenderId, {
          ...(query.limit !== undefined && { limit: query.limit }),
        });
        if (!result) {
          return reply.status(404).send({ error: 'sender not found' });
        }
        return result;
      },
    );

    app.post('/alternatives/swap', async (request, reply) => {
      const user = request.requireUser();
      const body = SwapAlternativeBody.parse(request.body);
      if (body.fromSenderId === body.toSenderId) {
        return reply.status(400).send({ error: 'fromSenderId and toSenderId must differ' });
      }
      const swapped = await executeSwap(opts, user.id, body);
      if (!swapped) {
        return reply.status(409).send({ error: 'no active subscription to swap from' });
      }
      return swapped;
    });

    app.post('/alternatives/outcome', async (request, reply) => {
      const user = request.requireUser();
      const body = AlternativeOutcomeBody.parse(request.body);
      await recordDialogOutcome(opts, user.id, {
        fromSenderId: body.fromSenderId,
        outcome:
          body.outcome === 'DISMISSED'
            ? AlternativeOutcome.DISMISSED
            : AlternativeOutcome.UNSUBSCRIBED,
      });
      return reply.status(204).send();
    });
  };
}
