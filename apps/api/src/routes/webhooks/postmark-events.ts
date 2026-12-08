import type { Prisma, PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync } from 'fastify';
import type { Config } from '../../config.js';
import { PostmarkEventPayload, mapPostmarkEvent } from '../../schemas/postmark-events.js';
import { POSTMARK_WEBHOOK_TOKEN_HEADER, safeCompareSecret } from '../../utils/webhook-token.js';
import { normalizeEmail, suppress } from '../../services/email-suppression.js';
import { createFixedWindowLimiter } from '../../utils/fixed-window.js';

export interface PostmarkEventsRoutesOptions {
  prisma: PrismaClient;
  config: Config;
}

/**
 * Outbound delivery telemetry from Postmark (delivery / bounce / spam /
 * open / click / subscription-change). Authenticated by the same shared-token
 * header as the inbound webhook. Records one `EmailEvent` per tracked event
 * and adds the recipient to the suppression list on hard bounce / spam /
 * unsubscribe. Returns 503 until POSTMARK_WEBHOOK_SECRET is configured.
 */
/**
 * Postmark inbound payloads carry the full HTML body inline, so they routinely
 * exceed Fastify's 1 MiB default. A 413 there is not a dropped request but a
 * dropped *edition*: Postmark retries, keeps getting 413, and eventually gives
 * up — the same permanent-loss shape the 25 MB ceiling on the raw-MIME route
 * exists to avoid. Matched to Postmark's own inbound limit.
 */
const MAX_POSTMARK_JSON_BYTES = 25 * 1024 * 1024;

export function postmarkEventsRoutes(opts: PostmarkEventsRoutesOptions): FastifyPluginAsync {
  // Shares INBOUND_RATE_PER_MINUTE rather than growing an env var of its own:
  // both are Postmark webhooks answering the same provider at comparable
  // volume, and a second knob nobody tunes is worse than one that is already
  // documented.
  const limiter = createFixedWindowLimiter(opts.config.INBOUND_RATE_PER_MINUTE, 60);

  return async (app) => {
    app.post(
      '/webhooks/postmark/events',
      { bodyLimit: MAX_POSTMARK_JSON_BYTES },
      async (request, reply) => {
        const expected = opts.config.POSTMARK_WEBHOOK_SECRET;
        if (!expected) {
          return reply.status(503).send({ error: 'Outbound event webhook not configured' });
        }

        const provided = request.headers[POSTMARK_WEBHOOK_TOKEN_HEADER];
        if (typeof provided !== 'string' || !safeCompareSecret(provided, expected)) {
          return reply.status(401).send({ error: 'Unauthorized' });
        }

        // Exempt from the global ceiling on the grounds that it carries its own
        // limiter, which until now it did not. After the token check, so forged
        // traffic cannot exhaust the window and lock out the real provider.
        if (!limiter.allow(`postmark-events:${request.ip}`)) {
          return reply.status(429).send({ error: 'RateLimited' });
        }

        const parsed = PostmarkEventPayload.safeParse(request.body);
        if (!parsed.success) {
          return reply.status(400).send({
            error: 'Bad Request',
            message: 'Invalid Postmark event payload',
            issues: parsed.error.issues,
          });
        }

        const mapped = mapPostmarkEvent(parsed.data);
        if (!mapped) {
          // Untracked record type or missing recipient — ack so Postmark stops
          // retrying, but persist nothing.
          return reply.status(200).send({ status: 'ignored' });
        }

        await opts.prisma.emailEvent.create({
          data: {
            type: mapped.type,
            recipient: normalizeEmail(mapped.recipient),
            messageId: mapped.messageId,
            metadata: parsed.data as Prisma.InputJsonValue,
            occurredAt: mapped.occurredAt,
          },
        });

        if (mapped.suppression) {
          const detail = parsed.data.Description ?? parsed.data.Details;
          await suppress(
            { prisma: opts.prisma },
            {
              email: mapped.recipient,
              reason: mapped.suppression.reason,
              ...(detail ? { detail } : {}),
            },
          );
        }

        return reply.status(200).send({ status: 'accepted' });
      },
    );
  };
}
