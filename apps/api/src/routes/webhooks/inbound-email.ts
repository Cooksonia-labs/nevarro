import type { FastifyPluginAsync } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import type { Config } from '../../config.js';
import {
  envelopeHintFor,
  selectAdapter,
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

export interface InboundEmailRoutesOptions {
  prisma: PrismaClient;
  config: Config;
  /** Hands a stored row to the ingestion queue. Absent -> stored, swept later. */
  enqueueIngestion?: (rawInboundEmailId: string) => Promise<void>;
  /**
   * Shared with the Postmark route and `GET /admin/inbound`, so one process
   * reports one set of numbers no matter which URL the mail came in on.
   */
  rejectionCounters?: RejectionCounters;
}

/**
 * `POST /api/email/inbound` — the provider-agnostic inbound endpoint.
 *
 * One URL, four providers (Postmark, Mailgun, AWS SES, Cloudflare Email
 * Workers), selected by `?provider=` or sniffed from the request shape. Which
 * provider we run on is
 * an operational choice — deliverability, price, region — and swapping should
 * not be a code change.
 *
 * The incumbent `/webhooks/postmark/inbound` stays live and unchanged; both now
 * share `handleInboundDelivery`, so there's one answer to "what happens when
 * mail arrives". Postmark's production config can keep pointing at the old URL
 * indefinitely.
 *
 * Always answers 200 once the payload is stored, including for mail that fails
 * sender authentication. A 4xx would make the provider redeliver forever, and
 * on a spoof it would tell the sender their probe was rejected.
 */
/**
 * Cloudflare's own inbound ceiling. Matching it exactly is load-bearing: the
 * Worker relays anything Cloudflare accepted, and a smaller limit here would
 * 413 a message it already took delivery of. The Worker treats 413 as
 * transient, so the sender would retry the same oversized message until it
 * bounced — a permanent loss dressed up as a retry loop.
 */
export const MAX_INBOUND_MIME_BYTES = 25 * 1024 * 1024;

export function inboundEmailRoutes(opts: InboundEmailRoutesOptions): FastifyPluginAsync {
  const limiter = createFixedWindowLimiter(opts.config.INBOUND_RATE_PER_MINUTE, 60);
  const counters = opts.rejectionCounters ?? createRejectionCounters();
  const recordLimiter = createFixedWindowLimiter(opts.config.INBOUND_REJECT_RECORD_PER_MINUTE, 60);

  return async (app) => {
    // Raw MIME for the Cloudflare provider, which posts the message bytes
    // rather than JSON. Two reasons this is safe where the Stripe webhook's
    // parser was not (see the comment in `routes/billing.ts`): it is registered
    // inside this plugin's own encapsulation context, which holds exactly one
    // route, and it adds a *new* content type instead of overriding
    // `application/json` — so the Postmark, Mailgun and SES paths through this
    // same route still get a parsed body.
    //
    // The limit lives on the parser, not the route. A route-level `bodyLimit`
    // would apply to every content type and silently raise the ceiling for the
    // three JSON providers too.
    app.addContentTypeParser(
      'message/rfc822',
      { parseAs: 'buffer', bodyLimit: MAX_INBOUND_MIME_BYTES },
      (_req, body, done) => done(null, body),
    );

    app.post('/api/email/inbound', async (request, reply) => {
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
      const bytes = Buffer.isBuffer(request.body) ? request.body.length : undefined;
      const contentType = request.headers['content-type'];

      const adapter = selectAdapter(inbound);
      if (!adapter) {
        await recordInboundRejection(rejectDeps, {
          reason: 'provider_unrecognised',
          status: 400,
          provider: 'unknown',
          durable: false,
          bytes,
          contentType,
          requestedProvider: String(inbound.query.provider ?? '').slice(0, 32),
        });
        return reply
          .status(400)
          .send({ error: 'Bad Request', message: 'Unrecognised inbound provider' });
      }

      // Authenticate before anything else touches the body.
      const auth = adapter.authenticate(inbound, opts.config);
      if (auth !== 'ok') {
        await recordInboundRejection(rejectDeps, {
          reason: authRejectionReason(auth),
          status: 401,
          provider: adapter.provider,
          // Unauthenticated: a row per request would be an anonymous unbounded
          // write. The counter and the boot check carry this one.
          durable: false,
          bytes,
          contentType,
        });
        return reply.status(401).send({ error: 'Unauthorized' });
      }

      // Past this line the caller has proven they hold the shared secret, so
      // reading the envelope off the request is safe.
      const envelope = envelopeHintFor(adapter, inbound);

      // Rate limit *after* verification: keying on IP alone would let a flood of
      // forged requests exhaust the window and lock out the real provider.
      if (!limiter.allow(`${adapter.provider}:${request.ip}`)) {
        await recordInboundRejection(rejectDeps, {
          reason: 'rate_limited',
          status: 429,
          provider: adapter.provider,
          // Self-healing: the provider retries into the next window, so nothing
          // is lost and a write here would invert the shedding it belongs to.
          durable: false,
          envelopeRecipient: envelope.recipient,
          envelopeSender: envelope.sender,
          bytes,
          contentType,
        });
        return reply.status(429).send({ error: 'RateLimited' });
      }

      let normalized: NormalizedInbound;
      try {
        normalized = await adapter.normalize(inbound);
      } catch (err) {
        if (!(err instanceof InboundParseError)) throw err;
        await recordInboundRejection(rejectDeps, {
          reason: err.reason,
          status: 400,
          provider: adapter.provider,
          // Terminal: every retry parses the same bytes into the same failure
          // until the sending MTA bounces it. A permanently lost edition is
          // exactly what has to leave a trace.
          durable: true,
          envelopeRecipient: envelope.recipient,
          envelopeSender: envelope.sender,
          bytes,
          contentType,
          detail: err.detail,
        });
        return reply.status(400).send({
          error: 'Bad Request',
          message: `Invalid ${adapter.provider} inbound payload`,
        });
      }

      const result = await handleInboundDelivery(
        {
          prisma: opts.prisma,
          logger: request.log,
          ...(opts.enqueueIngestion ? { enqueueIngestion: opts.enqueueIngestion } : {}),
        },
        normalized,
      );

      return reply
        .status(200)
        .send({ status: result.verdict === 'fail' ? 'rejected' : 'accepted' });
    });
  };
}
