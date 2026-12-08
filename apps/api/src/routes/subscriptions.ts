import type { PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync } from 'fastify';
import type { Config } from '../config.js';
import { requirePlan } from '../core/plan-guard.js';
import {
  getCancelCandidates,
  getSavings,
  getSubscriptionSummary,
  listSubscriptionsWithCost,
} from '../services/subscriptions-service.js';
import { runUnsubscribeCascade } from '../services/unsubscribe/cascade.js';
import { requestBrowserUnsubscribe } from '../services/unsubscribe/browser-fallback.js';
import type { SignedUrlSigner } from '../services/r2.js';
import type { DnsLookup } from '../services/url-guard.js';
import { SubscribeBody } from '../schemas/subscriptions.js';
import { checkSubscribeAllowed } from '../services/subscriptions/subscribe-guard.js';
import {
  subscribeUserToSource,
  type SourceSubscriptionStatus,
} from '../services/subscriptions/subscription-manager.js';

export type {
  UnsubQueueLike,
  UnsubscribeCascadeQueues as UnsubscribeCascadeDeps,
} from '../services/unsubscribe/cascade.js';
import type { UnsubscribeCascadeQueues } from '../services/unsubscribe/cascade.js';

export interface SubscriptionsRoutesOptions {
  /** Producer side of `subscribe.provision`; see sources.ts. */
  /** Hand a seeded excerpt to the `issue.hydrate` queue. Absent = store PENDING only. */
  onThinIssueStored?: (issueId: string) => void | Promise<void>;
  subscribeQueue?: {
    add: (
      name: string,
      data: { subscriptionId: string; domain: string },
      opts?: object,
    ) => Promise<unknown>;
  };
  prisma: PrismaClient;
  config: Config;
  /** Absent (e.g. some tests) -> POST /subscriptions/:id/unsubscribe returns 503. */
  unsubscribe?: UnsubscribeCascadeQueues;
  /** R2 signer for seeding issue HTML. Absent -> POST /materialize returns 503. */
  signer?: SignedUrlSigner;
  /** Override the feed fetch (tests). */
  seedFetch?: typeof fetch;
  /** Override the SSRF-guard DNS resolver (tests). */
  seedDnsLookup?: DnsLookup;
  /** Absolute base for /proxy/image rewrites in seeded issue HTML. */
  proxyBase?: string;
  /** Override the provider-signup fetch (tests). */
  signupFetch?: typeof fetch;
}

export function subscriptionsRoutes(opts: SubscriptionsRoutesOptions): FastifyPluginAsync {
  return async (app) => {
    app.get('/subscriptions', async (request) => {
      const user = request.requireUser();
      return listSubscriptionsWithCost(opts, user.id);
    });

    // Spend hero-card summary: this month vs last, paid/free split, best +
    // worst value by cost-per-read (Task 6.1).
    app.get('/subscriptions/summary', async (request) => {
      const user = request.requireUser();
      return getSubscriptionSummary(opts, user.id);
    });

    // Up to 3 paid, established, barely-read subs worth cancelling (Task 6.2).
    //
    // Pro tier. Note the asymmetry with GET /subscriptions above, which stays
    // open: "Spend overview" is a Free row, and `costPerReadCents` on it is
    // already `null`-means-"not enough reads yet" — redacting it for Free users
    // would overload that null and tell a heavy reader something false. The
    // cost-per-read figure is gated in the UI instead. No-op until
    // PLAN_ENFORCEMENT is on.
    app.get(
      '/subscriptions/cancel-candidates',
      { preHandler: [requirePlan(opts.config, 'PAID')] },
      async (request) => {
        const user = request.requireUser();
        return { candidates: await getCancelCandidates(opts, user.id) };
      },
    );

    // Cumulative savings from cancelling paid subs (Task 6.3).
    app.get('/subscriptions/savings', async (request) => {
      const user = request.requireUser();
      return getSavings(opts, user.id);
    });

    /**
     * Materialize a discovery follow into a real inbox subscription: upsert the
     * sender + subscription and seed recent readable issues from the
     * newsletter's public feed. Idempotent — re-subscribing dedupes onto the
     * same sender/issues. Issue seeding is best-effort; a subscription with no
     * findable feed still succeeds (issuesSeeded: 0).
     */
    /**
     * The single provisioned subscribe. Every client surface funnels here.
     *
     * There is no other subscribe endpoint. `POST /subscriptions/materialize`
     * was removed rather than documented-as-internal: it created the row and
     * seeded the feed while writing no `provisionState`, no `deliverySource`, no
     * ingest alias and never telling the search service — and a route that looks
     * like a subscribe will be used as one. Four of six surfaces reached for it
     * exactly that way. `materializeSubscription` survives as the in-process
     * seeding primitive this route calls through the manager.
     *
     * Accepts either a catalog/web item (domain + name) or a bare `senderId` for
     * an already-known sender. The latter is resolved to its domain here so both
     * converge on `subscribeUserToSource` rather than leaving one path bare.
     */
    app.post('/subscriptions/subscribe', async (request, reply) => {
      const user = request.requireUser();
      if (!opts.signer) {
        return reply
          .status(503)
          .send({ error: 'Service Unavailable', message: 'Issue storage not configured' });
      }

      const rejection = await checkSubscribeAllowed(opts.prisma, opts.config, user.id);
      if (rejection) {
        return reply.status(429).send({ error: 'RateLimited', message: rejection.message });
      }

      const body = SubscribeBody.parse(request.body);

      let input: Parameters<typeof subscribeUserToSource>[2];
      if ('senderId' in body) {
        // Recommendations know the sender, not the publication. `domain` is read
        // from the sender row rather than derived from the synthetic
        // `feed+<slug>@…` address: that encoding replaces dots with hyphens, and
        // hyphens are legal in domains, so reversing it is lossy and silently
        // wrong (`my-newsletter.substack.com` -> `my.newsletter.substack.com`).
        const sender = await opts.prisma.newsletterSender.findUnique({
          where: { id: body.senderId },
          select: { domain: true, fromName: true },
        });
        if (!sender) {
          return reply.status(404).send({ error: 'NotFound', message: 'Sender not found' });
        }
        input = {
          // Bind to THIS sender. Passing only its domain would re-derive the
          // synthetic discovery sender, subscribing the user to a different row
          // than the one they asked for.
          senderId: body.senderId,
          domain: sender.domain,
          name: sender.fromName,
          ...(body.costCents != null ? { costCents: body.costCents } : {}),
          ...(body.period ? { period: body.period } : {}),
          // Only ever raises the flag (`upsertSource` refuses to clear it), so a
          // caller that does not know cannot un-gate a paywall we already knew
          // about. See the note on the other branch.
          ...(body.paid != null ? { paid: body.paid } : {}),
        };
      } else {
        input = {
          domain: body.domain,
          name: body.name,
          ...(body.signupUrl ? { signupUrl: body.signupUrl } : {}),
          ...(body.category != null ? { category: body.category } : {}),
          ...(body.feedUrl ? { rssUrl: body.feedUrl } : {}),
          ...(body.costCents != null ? { costCents: body.costCents } : {}),
          ...(body.period ? { period: body.period } : {}),
          // `paid` was accepted by the schema and then dropped here, so the one
          // path that needs it never delivered it: a first-ever subscribe
          // *creates* the source row, leaving nothing for the offline backfill
          // to have marked, and the worker would launch a browser at a paywall.
          // Distinct from `costCents` — that is a price this reader picked, and
          // a publication charges whether or not anyone picked one.
          ...(body.paid != null ? { paid: body.paid } : {}),
        };
      }

      const status: SourceSubscriptionStatus = await subscribeUserToSource(
        {
          prisma: opts.prisma,
          config: opts.config,
          signer: opts.signer,
          ...(opts.seedFetch ? { seedFetch: opts.seedFetch } : {}),
          ...(opts.seedDnsLookup ? { seedDnsLookup: opts.seedDnsLookup } : {}),
          ...(opts.signupFetch ? { signupFetch: opts.signupFetch } : {}),
          ...(opts.proxyBase !== undefined ? { proxyBase: opts.proxyBase } : {}),
          ...(opts.onThinIssueStored ? { onThinIssueStored: opts.onThinIssueStored } : {}),
        },
        user.id,
        input,
      );
      return reply.status(201).send(status);
    });

    /**
     * Three-tier unsubscribe cascade: RFC 8058 one-click -> mailto fallback
     * -> queued headless-browser attempt. Tiers 1-2 run inline (both are a
     * single request/queue hop); tier 3 always runs in the dedicated
     * Playwright worker.
     */
    app.post<{ Params: { id: string } }>(
      '/subscriptions/:id/unsubscribe',
      // Pro. Note this gates only the *in-app* button — the public
      // `GET`/`POST /unsubscribe` email-link path in `routes/unsubscribe.ts` is
      // an RFC 8058 compliance surface and stays open to everyone, always.
      { preHandler: [requirePlan(opts.config, 'PAID')] },
      async (request, reply) => {
        const user = request.requireUser();
        const subscription = await opts.prisma.subscription.findUnique({
          where: { id: request.params.id },
          select: { id: true, userId: true, sourceId: true, listUnsubscribeHttp: true },
        });
        if (!subscription || subscription.userId !== user.id) {
          return reply.status(404).send({ error: 'Not Found' });
        }
        if (!opts.unsubscribe) {
          return reply
            .status(503)
            .send({ error: 'Service Unavailable', message: 'Unsubscribe engine not configured' });
        }

        const { tier } = await runUnsubscribeCascade(
          { prisma: opts.prisma, logger: request.log, queues: opts.unsubscribe },
          user.id,
          subscription,
        );

        // Stop the publication, not one of the two routes it reaches by.
        //
        // A reader who subscribed by domain and later received email holds two
        // rows for one publication — the feed sender and the sender the
        // publisher mails from — and `GET /subscriptions` deliberately shows
        // them as one entry. Cancelling only the row that was clicked would
        // leave the other ACTIVE, so the publication would reappear in the list
        // and keep delivering, which is precisely the "I unsubscribed and it is
        // still here" that unsubscribing exists to prevent.
        //
        // Only the local rows: the cascade above is what tells the *publisher*
        // to stop, and it is addressed to the row that carries their
        // List-Unsubscribe headers. A feed sender has nobody to tell.
        if (subscription.sourceId) {
          await opts.prisma.subscription.updateMany({
            where: {
              userId: user.id,
              sourceId: subscription.sourceId,
              id: { not: subscription.id },
            },
            data: {
              status: 'UNSUBSCRIBED',
              provisionState: 'CANCELLED',
              provisionDetail: 'You unsubscribed from this publication.',
              provisionUpdatedAt: new Date(),
              // Frees the unique index and stops alias routing, exactly as
              // `unsubscribeUserFromSource` does for the row it cancels.
              ingestAddress: null,
            },
          });
        }

        const updated = await opts.prisma.subscription.findUniqueOrThrow({
          where: { id: subscription.id },
          select: { id: true, status: true, unsubState: true, listUnsubscribeHttp: true },
        });
        return reply.status(200).send({
          subscriptionId: updated.id,
          status: updated.status,
          unsubState: updated.unsubState,
          tier,
          listUnsubscribeHttp: updated.listUnsubscribeHttp,
        });
      },
    );

    /**
     * Tier 3, and the only way to reach it: the reader has seen that tiers 1-2
     * failed, has been told what this does, and has asked for it.
     *
     * A separate route rather than a `useBrowser` flag on the call above. The
     * bug being fixed was precisely that a boolean-shaped decision got made
     * unconditionally, in two places; a parameter defaulting to false is one
     * careless default away from being that bug again. A distinct path also
     * reads unambiguously in a log or an audit — a request to `/finish` is a
     * reader asking, and nothing else can produce one.
     *
     * Consent is the call itself. Nothing is persisted, so there is no
     * migration and no "always allow this newsletter" to leak back into
     * automation.
     */
    app.post<{ Params: { id: string } }>(
      '/subscriptions/:id/unsubscribe/finish',
      { preHandler: [requirePlan(opts.config, 'PAID')] },
      async (request, reply) => {
        const user = request.requireUser();
        const subscription = await opts.prisma.subscription.findUnique({
          where: { id: request.params.id },
          select: {
            id: true,
            userId: true,
            listUnsubscribeHttp: true,
            unsubState: true,
          },
        });
        // 404 rather than 403 for someone else's subscription — same rule the
        // rest of this file follows, so an id cannot be probed for existence.
        if (!subscription || subscription.userId !== user.id) {
          return reply.status(404).send({ error: 'Not Found' });
        }
        if (!opts.unsubscribe) {
          return reply
            .status(503)
            .send({ error: 'Service Unavailable', message: 'Unsubscribe engine not configured' });
        }

        const outcome = await requestBrowserUnsubscribe(
          {
            prisma: opts.prisma,
            logger: request.log,
            config: opts.config,
            queues: opts.unsubscribe,
          },
          subscription,
        );

        if (!outcome.ok) {
          if (outcome.reason === 'disabled') {
            return reply.status(503).send({
              error: 'Service Unavailable',
              message: 'Browser unsubscribe is switched off.',
            });
          }
          // Both remaining cases are "this request does not make sense for
          // this row", which is the client's problem to render, not a server
          // fault: either there is no publisher page to drive, or the
          // subscription is not sitting at MANUAL_REQUIRED.
          return reply.status(409).send({
            error: 'Conflict',
            message:
              outcome.reason === 'no-http-link'
                ? 'This publisher offers no unsubscribe page to open.'
                : 'This subscription is not waiting on a browser attempt.',
          });
        }

        const updated = await opts.prisma.subscription.findUniqueOrThrow({
          where: { id: subscription.id },
          select: { id: true, status: true, unsubState: true, listUnsubscribeHttp: true },
        });
        return reply.status(202).send({
          subscriptionId: updated.id,
          status: updated.status,
          unsubState: updated.unsubState,
          tier: outcome.tier,
          listUnsubscribeHttp: updated.listUnsubscribeHttp,
        });
      },
    );
  };
}
