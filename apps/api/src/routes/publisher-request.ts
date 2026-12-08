import type { PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync } from 'fastify';
import { SubmitPublisherRequestBody } from '../schemas/publisher-request.js';
import type { EmailTransport } from '../services/email-transport.js';
import { sendPublisherRequestEmail } from '../services/publisher-request-email.js';
import { createFixedWindowLimiter, type FixedWindowLimiter } from '../utils/fixed-window.js';

export interface PublisherRequestRoutesOptions {
  prisma: PrismaClient;
  emailTransport: EmailTransport;
  /** From address for the forwarded notification (config.EMAIL_FROM_ADDRESS). */
  fromAddress: string;
  /** Private inbox. Undefined until configured, in which case the row is the only record. */
  inboxAddress?: string | undefined;
  /** Injectable for tests. */
  limiter?: FixedWindowLimiter;
}

/**
 * The publisher opt-out.
 *
 * Nevarro publishes pages about other people's newsletters. Every one of those
 * pages carries a link here, and this is what makes that link mean something:
 * a publisher can ask for a correction or for removal without an account, and
 * the request lands somewhere a human reads.
 *
 * There is deliberately NO read side and no status lookup — same reasoning as
 * `POST /feedback`. A public tracker would turn "we will look at this" into a
 * queue with visible SLAs we have not promised.
 *
 * Actioning a removal is a code change rather than a flag on this row: the
 * publication moves to `OPT_OUT` in `packages/catalog/src/editorial.ts`, which
 * drops it from the catalog, the directory and the sitemap on the next build,
 * and its URL starts answering `410 Gone`. See `docs/PUBLISHER-REQUESTS.md`.
 */
export function publisherRequestRoutes(opts: PublisherRequestRoutesOptions): FastifyPluginAsync {
  /**
   * Per-IP burst control on the only unauthenticated WRITE in this API — the
   * one place an abuser needs no account to spend our storage. Reuses the
   * shared limiter rather than a second implementation: it is bounded
   * (MAX_TRACKED_KEYS), sweeps on an interval rather than per call, and uses a
   * monotonic clock so an NTP correction cannot hand out a free window.
   *
   * Five per hour. Deliberately generous for the honest case — a publisher
   * files one request, once — and deliberately not lower, because the failure
   * mode of a tight limit here is a publisher who cannot object to being
   * listed, which is worse than a few junk rows.
   */
  const limiter = opts.limiter ?? createFixedWindowLimiter(5, 60 * 60);

  return async (app) => {
    app.post('/publisher-requests', async (request, reply) => {
      // `request.ip` is only trustworthy because server.ts pins trustProxy to
      // exactly one hop — see apps/api/src/trust-proxy.ts. A bare `true` there
      // would collapse every client into one bucket and this limit with it.
      if (!limiter.allow(request.ip)) {
        return reply
          .code(429)
          .send({ error: 'Too many requests. Email us instead and we will pick it up.' });
      }

      const body = SubmitPublisherRequestBody.parse(request.body);

      const row = await opts.prisma.publisherRequest.create({
        data: {
          publication: body.publication,
          kind: body.kind,
          email: body.email,
          message: body.message,
        },
        select: { id: true, createdAt: true },
      });

      // Best-effort forward. The row above is the source of truth, so a dead or
      // unconfigured mail path must never turn a stored request into a 500 —
      // the publisher would retry and we would collect duplicates of a request
      // we already have. Same rule as the feedback route.
      if (opts.inboxAddress) {
        try {
          await sendPublisherRequestEmail(
            {
              transport: opts.emailTransport,
              fromAddress: opts.fromAddress,
              inboxAddress: opts.inboxAddress,
            },
            {
              publication: body.publication,
              kind: body.kind,
              message: body.message,
              publisherEmail: body.email,
              createdAt: row.createdAt,
            },
          );
        } catch (err) {
          request.log.error(
            { err, publisherRequestId: row.id },
            'failed to forward publisher request to the private inbox',
          );
        }
      }

      return reply.code(202).send({ status: 'received' });
    });
  };
}
