/**
 * Stack Review endpoints — the "what's happening" panel's data.
 *
 * Both routes are owner-scoped and both 503 when `ANTHROPIC_API_KEY` is unset.
 * That 503 is load-bearing: it's what keeps the panel hidden in production until
 * the key is provisioned, rather than shipping an empty box.
 *
 * Deliberately absent: any `/stack/:token` variant. A review is grounded partly
 * on the owner's own subscribed editions, so it is never served on a share link.
 */
import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { type Config, isAskConfigured } from '../config.js';
import type { SignedUrlSigner } from '../services/r2.js';
import { createR2BodyLoader } from '../services/typesense/index.js';
import { StackNotFoundError } from '../services/stacks-service.js';
import {
  getStackReview,
  getStacksRollup,
  type StackReviewDeps,
} from '../services/stack-review/stack-review-service.js';

export interface StackReviewRoutesOptions {
  prisma: PrismaClient;
  config: Config;
  /** R2 signer, for loading edition bodies. Absent → reviews ground on snippets. */
  signer?: SignedUrlSigner;
  /** Test seam: overrides the Anthropic call. */
  fetchImpl?: typeof fetch;
}

export function stackReviewRoutes(opts: StackReviewRoutesOptions): FastifyPluginAsync {
  return async (app) => {
    const { prisma, config } = opts;
    const deps: StackReviewDeps = {
      prisma,
      config,
      // Gives the AI service somewhere to emit its per-call telemetry line.
      logger: app.log,
      ...(opts.signer ? { bodyLoader: createR2BodyLoader(opts.signer) } : {}),
      ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
    };

    /** 503 while unconfigured, so the client can hide the feature entirely. */
    const unavailable = (reply: FastifyReply) =>
      reply.status(503).send({
        error: 'ServiceUnavailable',
        message: 'Stack review is not configured yet',
      });

    // `/stacks/review/rollup` and `/stacks/:id/review` don't collide (the third
    // segment differs), and find-my-way prioritizes static segments over
    // parametric ones anyway — but a stack literally named "review" is still a
    // reason to keep the rollup on its own third segment rather than at
    // `/stacks/rollup`.
    app.get('/stacks/review/rollup', async (request, reply) => {
      const user = request.requireUser();
      if (!isAskConfigured(config)) return unavailable(reply);
      return reply.send(await getStacksRollup(deps, user.id));
    });

    app.get('/stacks/:id/review', async (request, reply) => {
      const user = request.requireUser();
      if (!isAskConfigured(config)) return unavailable(reply);
      const { id } = request.params as { id: string };
      try {
        return reply.send(await getStackReview(deps, user.id, id));
      } catch (err) {
        if (err instanceof StackNotFoundError) {
          return reply.status(404).send({ error: 'NotFound', message: 'Stack not found' });
        }
        throw err;
      }
    });
  };
}
