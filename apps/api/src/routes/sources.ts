import type { FastifyPluginAsync } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import type { Config } from '../config.js';
import {
  ListSourcesQuery,
  SubscribeToSourceBody,
  VerificationAckBody,
} from '../schemas/sources.js';
import {
  getSource,
  listSources,
  subscribedSourceIds,
  type SourceRecord,
} from '../services/sources/source-service.js';
import {
  checkSubscriptionStatus,
  handleVerificationRequired,
  subscribeUserToSource,
  SubscriptionNotFoundError,
  unsubscribeUserFromSource,
  type SourceSubscriptionStatus,
} from '../services/subscriptions/subscription-manager.js';
import {
  runUnsubscribeCascade,
  type UnsubscribeCascadeQueues,
} from '../services/unsubscribe/cascade.js';
import { checkSubscribeAllowed } from '../services/subscriptions/subscribe-guard.js';
import { requirePlan } from '../core/plan-guard.js';
import type { SignedUrlSigner } from '../services/r2.js';
import type { DnsLookup } from '../services/url-guard.js';

export interface SourcesRoutesOptions {
  prisma: PrismaClient;
  config: Config;
  /** R2 signer for seeded issue HTML. Absent -> subscribe returns 503. */
  signer?: SignedUrlSigner;
  /** The existing three-tier cascade. Absent -> we cancel locally only. */
  unsubscribe?: UnsubscribeCascadeQueues;
  /** Override the feed fetch (tests). */
  seedFetch?: typeof fetch;
  /** Override the SSRF-guard DNS resolver (tests). */
  seedDnsLookup?: DnsLookup;
  /** Override the provider-signup fetch (tests). */
  signupFetch?: typeof fetch;
  /**
   * Producer side of `subscribe.provision`. Present in production; absent in
   * tests, where the manager then records state without enqueueing.
   *
   * This is what makes a tap actually reach a publisher. Without it,
   * `subscribeUserToSource` minted an alias, recorded a row, and stopped — the
   * reader saw a subscription and no publisher ever heard of them.
   */
  /** Hand a seeded excerpt to the `issue.hydrate` queue. Absent = store PENDING only. */
  onThinIssueStored?: (issueId: string) => void | Promise<void>;
  subscribeQueue?: {
    add: (
      name: string,
      data: { subscriptionId: string; domain: string },
      opts?: object,
    ) => Promise<unknown>;
  };
  /** Absolute base for /proxy/image rewrites in seeded issue HTML. */
  proxyBase?: string;
}

/** A source as the dashboard sees it: catalog facts plus the caller's own state. */
export interface SourceListItem extends SourceRecord {
  /** Whether *this* user already follows it. Never leaks anyone else's state. */
  subscribed: boolean;
}

export interface ListSourcesResponse {
  items: SourceListItem[];
  nextCursor: string | null;
}

export function sourcesRoutes(opts: SourcesRoutesOptions): FastifyPluginAsync {
  const deps = { prisma: opts.prisma };
  const proOnly = { preHandler: [requirePlan(opts.config, 'PAID')] };

  return async (app) => {
    app.get('/sources', async (request): Promise<ListSourcesResponse> => {
      const user = request.requireUser();
      const query = ListSourcesQuery.parse(request.query);

      const { items, nextCursor } = await listSources(
        deps,
        query,
        query.excludeSubscribed ? { excludeSubscribedForUserId: user.id } : {},
      );
      const subscribed = await subscribedSourceIds(
        deps,
        user.id,
        items.map((s) => s.id),
      );

      return {
        items: items.map((s) => ({ ...s, subscribed: subscribed.has(s.id) })),
        nextCursor,
      };
    });

    app.get('/sources/:id', async (request, reply) => {
      const user = request.requireUser();
      const { id } = request.params as { id: string };

      const source = await getSource(deps, id);
      // 404 rather than 403 for anything the caller can't have — existence is
      // never leaked by status code (the house rule from issues/ask/stacks).
      if (!source) {
        return reply.status(404).send({ error: 'NotFound', message: 'Source not found' });
      }

      const subscribed = await subscribedSourceIds(deps, user.id, [source.id]);
      return { ...source, subscribed: subscribed.has(source.id) } satisfies SourceListItem;
    });

    /**
     * One-click subscribe. Seeds from the publisher's feed, asks its signup API
     * when the feed gave us nothing, and reports honestly where that got to —
     * including "a human has to finish this", which the client renders as the
     * verification modal.
     */
    app.post('/sources/:id/subscribe', async (request, reply) => {
      const user = request.requireUser();
      const { id } = request.params as { id: string };

      if (!opts.signer) {
        return reply
          .status(503)
          .send({ error: 'ServiceUnavailable', message: 'Issue storage not configured' });
      }
      const rejection = await checkSubscribeAllowed(opts.prisma, opts.config, user.id);
      if (rejection) {
        return reply.status(429).send({ error: 'RateLimited', message: rejection.message });
      }

      const source = await getSource(deps, id);
      if (!source) {
        return reply.status(404).send({ error: 'NotFound', message: 'Source not found' });
      }
      const body = SubscribeToSourceBody.parse(request.body ?? {});

      const status = await subscribeUserToSource(managerDeps(opts, request.log), user.id, {
        domain: source.domain,
        name: source.name,
        description: body.description ?? source.description,
        category: body.category ?? source.category,
        website: body.website ?? source.website,
        signupUrl: body.signupUrl ?? source.signupUrl,
        rssUrl: body.rssUrl ?? source.rssUrl,
        platform: body.platform ?? source.platform,
        costCents: body.costCents,
      });

      return reply.status(201).send(status);
    });

    // Pro — the same in-app unsubscribe as `/subscriptions/:id/unsubscribe`.
    // The public email-link path stays open; see `routes/unsubscribe.ts`.
    app.post('/sources/:id/unsubscribe', proOnly, async (request, reply) => {
      const user = request.requireUser();
      const { id } = request.params as { id: string };

      try {
        const status = await unsubscribeUserFromSource(managerDeps(opts, request.log), user.id, id);
        return reply.status(200).send(status);
      } catch (err) {
        if (err instanceof SubscriptionNotFoundError) {
          return reply.status(404).send({ error: 'NotFound', message: 'Subscription not found' });
        }
        throw err;
      }
    });

    app.get('/sources/:id/subscription', async (request, reply) => {
      const user = request.requireUser();
      const { id } = request.params as { id: string };

      try {
        const status = await checkSubscriptionStatus(managerDeps(opts, request.log), user.id, id);
        return reply.status(200).send(status);
      } catch (err) {
        if (err instanceof SubscriptionNotFoundError) {
          return reply.status(404).send({ error: 'NotFound', message: 'Subscription not found' });
        }
        throw err;
      }
    });

    /**
     * The verification modal's "Continue". Records that the user went off to
     * finish signup with the publisher — and pointedly does **not** flip the
     * subscription to active. Clicking a button is not evidence that signup
     * worked; only a delivered edition is, and showing a green check here would
     * be a lie the user discovers a week later.
     */
    app.post('/sources/:id/verification-ack', async (request, reply) => {
      const user = request.requireUser();
      const { id } = request.params as { id: string };
      const body = VerificationAckBody.parse(request.body);

      try {
        const status = await handleVerificationRequired(
          managerDeps(opts, request.log),
          user.id,
          id,
          body.reason ?? 'publisher_restriction',
          { acknowledged: true },
        );
        return reply.status(200).send(status);
      } catch (err) {
        if (err instanceof SubscriptionNotFoundError) {
          return reply.status(404).send({ error: 'NotFound', message: 'Subscription not found' });
        }
        throw err;
      }
    });
  };
}

/**
 * Assemble the manager's deps, wiring the *existing* unsubscribe cascade in as
 * an injected callback rather than reimplementing any of it here.
 */
function managerDeps(
  opts: SourcesRoutesOptions,
  logger: Parameters<typeof runUnsubscribeCascade>[0]['logger'],
) {
  const queues = opts.unsubscribe;
  return {
    prisma: opts.prisma,
    config: opts.config,
    signer: opts.signer!,
    ...(opts.seedFetch ? { seedFetch: opts.seedFetch } : {}),
    ...(opts.seedDnsLookup ? { seedDnsLookup: opts.seedDnsLookup } : {}),
    ...(opts.signupFetch ? { signupFetch: opts.signupFetch } : {}),
    ...(opts.proxyBase !== undefined ? { proxyBase: opts.proxyBase } : {}),
    ...(opts.subscribeQueue ? { subscribeQueue: opts.subscribeQueue } : {}),
    ...(opts.onThinIssueStored ? { onThinIssueStored: opts.onThinIssueStored } : {}),
    ...(queues
      ? {
          runUnsubscribeCascade: async (subscriptionId: string): Promise<void> => {
            const sub = await opts.prisma.subscription.findUnique({
              where: { id: subscriptionId },
              select: { id: true, listUnsubscribeHttp: true, userId: true },
            });
            if (!sub) return;
            await runUnsubscribeCascade({ prisma: opts.prisma, logger, queues }, sub.userId, sub);
          },
        }
      : {}),
  };
}

export type { SourceSubscriptionStatus };
