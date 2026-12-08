import type { PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync } from 'fastify';
import type { Config } from '../../config.js';
import {
  envelopeHintFor,
  postmarkAdapter,
  type NormalizedInbound,
} from '../../services/email/inbound-adapters.js';
import { authRejectionReason, InboundParseError } from '../../services/email/inbound-failures.js';
import {
  createRejectionCounters,
  recordInboundRejection,
  type RejectionCounters,
} from '../../services/email/inbound-rejection.js';
import { handleInboundDelivery } from '../../services/email/inbound-intake.js';
import { createFixedWindowLimiter } from '../../utils/fixed-window.js';

export { POSTMARK_WEBHOOK_TOKEN_HEADER } from '../../services/email/inbound-adapters.js';

export interface PostmarkInboundRoutesOptions {
  prisma: PrismaClient;
  config: Config;
  /**
   * Hands a stored RawInboundEmail id to the ingestion queue. Optional so
   * the route works without Redis (tests, degraded mode); unprocessed rows
   * keep processedAt=null and can be swept later.
   */
  enqueueIngestion?: (rawInboundEmailId: string) => Promise<void>;
  /** Shared with the provider-agnostic route so both report one set of numbers. */
  rejectionCounters?: RejectionCounters;
}

/**
 * Postmark's inbound webhook — the URL configured in production.
 *
 * Now a thin delegate over the same adapter + intake the provider-agnostic
 * `/api/email/inbound` uses, so there is exactly one implementation of "what
 * happens when mail arrives". Behaviour is unchanged: same token header, same
 * payload validation, same store-then-enqueue-then-200 contract. It stays live
 * indefinitely — repointing Postmark at the new URL is an ops decision, not a
 * prerequisite for anything.
 */
/**
 * Postmark inbound payloads carry the full HTML body inline, so they routinely
 * exceed Fastify's 1 MiB default. A 413 there is not a dropped request but a
 * dropped *edition*: Postmark retries, keeps getting 413, and eventually gives
 * up — the same permanent-loss shape the 25 MB ceiling on the raw-MIME route
 * exists to avoid. Matched to Postmark's own inbound limit.
 */
const MAX_POSTMARK_JSON_BYTES = 25 * 1024 * 1024;

export function postmarkInboundRoutes(opts: PostmarkInboundRoutesOptions): FastifyPluginAsync {
  const limiter = createFixedWindowLimiter(opts.config.INBOUND_RATE_PER_MINUTE, 60);
  const counters = opts.rejectionCounters ?? createRejectionCounters();
  const recordLimiter = createFixedWindowLimiter(opts.config.INBOUND_REJECT_RECORD_PER_MINUTE, 60);

  return async (app) => {
    app.post(
      '/webhooks/postmark/inbound',
      { bodyLimit: MAX_POSTMARK_JSON_BYTES },
      async (request, reply) => {
        const inbound = {
          headers: request.headers as Record<string, unknown>,
          query: (request.query ?? {}) as Record<string, unknown>,
          body: request.body,
        };

        const rejectDeps = {
          prisma: opts.prisma,
          logger: request.log,
          counters,
          recordLimiter,
        };

        const auth = postmarkAdapter.authenticate(inbound, opts.config);
        if (auth !== 'ok') {
          await recordInboundRejection(rejectDeps, {
            reason: authRejectionReason(auth),
            status: 401,
            provider: 'postmark',
            durable: false,
            contentType: request.headers['content-type'],
          });
          return reply.status(401).send({ error: 'Unauthorized' });
        }

        const envelope = envelopeHintFor(postmarkAdapter, inbound);

        // `plugins/rate-limit.ts` exempts this route from the global ceiling on
        // the stated grounds that it carries its own limiter. It did not — only
        // `/api/email/inbound` constructed one — so this, the URL Postmark is
        // actually configured against in production, had no ceiling at all.
        //
        // After verification, for the reason the sibling route documents: keying
        // on IP before the secret check would let a flood of forged requests
        // exhaust the window and lock out the real provider.
        if (!limiter.allow(`postmark:${request.ip}`)) {
          await recordInboundRejection(rejectDeps, {
            reason: 'rate_limited',
            status: 429,
            provider: 'postmark',
            durable: false,
            envelopeRecipient: envelope.recipient,
            envelopeSender: envelope.sender,
          });
          return reply.status(429).send({ error: 'RateLimited' });
        }

        let normalized: NormalizedInbound;
        try {
          normalized = await postmarkAdapter.normalize(inbound);
        } catch (err) {
          if (!(err instanceof InboundParseError)) throw err;
          await recordInboundRejection(rejectDeps, {
            reason: err.reason,
            status: 400,
            provider: 'postmark',
            durable: true,
            envelopeRecipient: envelope.recipient,
            envelopeSender: envelope.sender,
            detail: err.detail,
          });
          return reply.status(400).send({
            error: 'Bad Request',
            message: 'Invalid Postmark inbound payload',
          });
        }

        await handleInboundDelivery(
          {
            prisma: opts.prisma,
            logger: request.log,
            ...(opts.enqueueIngestion ? { enqueueIngestion: opts.enqueueIngestion } : {}),
          },
          normalized,
        );

        return reply.status(200).send({ status: 'accepted' });
      },
    );
  };
}
