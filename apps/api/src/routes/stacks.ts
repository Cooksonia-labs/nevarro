import type { PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import type { Config } from '../config.js';
import { lacksPlan, requirePlan } from '../core/plan-guard.js';
import { PlanLimitReachedError, stackLimitFor } from '../core/plan-limits.js';
import type { SignedUrlSigner } from '../services/r2.js';
import type { DnsLookup } from '../services/url-guard.js';
import {
  AddStackItemBody,
  CreateStackBody,
  ExploreStacksQuery,
  ReorderStackItemsBody,
  SetPinnedStackBody,
  UpdateStackBody,
} from '../schemas/stacks.js';
import { getPinnedStack, setPinnedStack } from '../services/pinned-stack-service.js';
import {
  addStackItem,
  createStack,
  deleteStack,
  exploreStacks,
  fetchStackMetadata,
  getPublicStack,
  getStack,
  listSavedStacks,
  listStacks,
  removeStackItem,
  reorderStackItems,
  saveStack,
  StackNotFoundError,
  subscribeToPublicStack,
  subscribeToStack,
  unsaveStack,
  updateStack,
} from '../services/stacks-service.js';
import { buildStackOgSvg, buildStackPreviewHtml } from '../services/stack-og.js';

export interface StacksRoutesOptions {
  prisma: PrismaClient;
  config: Config;
  /** R2 signer for materializing a stack item that has no sender yet. Absent ->
   *  "Subscribe to all" still subscribes the items that have a real sender. */
  signer?: SignedUrlSigner;
  seedFetch?: typeof fetch;
  seedDnsLookup?: DnsLookup;
  proxyBase?: string;
  /** Public frontend origin, for the OG preview's canonical/refresh URL. */
  webOrigin?: string;
}

/** Map the one expected domain error to 404; rethrow everything else to the
 *  global handler. 404 (not 403) so a non-owner can't tell a stack exists. */
async function withNotFound<T>(reply: FastifyReply, fn: () => Promise<T>): Promise<T | void> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof StackNotFoundError) {
      return reply.status(404).send({ error: 'NotFound', message: 'Stack not found' });
    }
    throw err;
  }
}

export function stacksRoutes(opts: StacksRoutesOptions): FastifyPluginAsync {
  return async (app) => {
    const deps = { prisma: opts.prisma };
    /** Publishing a stack and browsing what others published are the Pro half
     *  of Stacks. Curating your own stays free, capped by `stackLimitFor`. */
    const proOnly = { preHandler: [requirePlan(opts.config, 'PAID')] };
    // Deps for any "subscribe to all" path (owner or public share link).
    const subscribeDeps = {
      prisma: opts.prisma,
      config: opts.config,
      ...(opts.signer ? { signer: opts.signer } : {}),
      ...(opts.seedFetch ? { seedFetch: opts.seedFetch } : {}),
      ...(opts.seedDnsLookup ? { seedDnsLookup: opts.seedDnsLookup } : {}),
      ...(opts.proxyBase !== undefined ? { proxyBase: opts.proxyBase } : {}),
    };

    app.get('/stacks', async (request) => {
      const user = request.requireUser();
      return { stacks: await listStacks(deps, user.id) };
    });

    // Community: the Explore grid + the viewer's saved shelf. Static paths, so
    // they resolve before the `/stacks/:id` param route.
    app.get('/stacks/explore', proOnly, async (request) => {
      const user = request.requireUser();
      const q = ExploreStacksQuery.parse(request.query);
      return {
        stacks: await exploreStacks(deps, user.id, {
          ...(q.category ? { category: q.category } : {}),
          ...(q.limit !== undefined ? { limit: q.limit } : {}),
        }),
      };
    });

    app.get('/stacks/saved', proOnly, async (request) => {
      const user = request.requireUser();
      return { stacks: await listSavedStacks(deps, user.id) };
    });

    // The stack pinned to the top of Home. Static paths, so they must stay
    // above the `/stacks/:id` param route or `pinned` is read as an id.
    //
    // Free, not `proOnly`: pinning is a reader arranging their own Home, and
    // curating your own stacks is the free half of the feature.
    app.get('/stacks/pinned', async (request) => {
      const user = request.requireUser();
      return { stack: await getPinnedStack(deps, user.id) };
    });

    app.put('/stacks/pinned', async (request, reply) => {
      const user = request.requireUser();
      const body = SetPinnedStackBody.parse(request.body);
      return withNotFound(reply, async () => ({
        stack: await setPinnedStack(deps, user.id, body.stackId),
      }));
    });

    app.post('/stacks', async (request, reply) => {
      const user = request.requireUser();
      const body = CreateStackBody.parse(request.body);
      try {
        const stack = await createStack(deps, user.id, body, stackLimitFor(opts.config, user));
        return reply.status(201).send(stack);
      } catch (err) {
        if (err instanceof PlanLimitReachedError) {
          return reply
            .status(403)
            .send({ error: 'upgrade_required', requiredPlan: 'PAID', limit: err.limit });
        }
        throw err;
      }
    });

    app.get('/stacks/:id', async (request, reply) => {
      const user = request.requireUser();
      const { id } = request.params as { id: string };
      return withNotFound(reply, () => getStack(deps, user.id, id));
    });

    app.patch('/stacks/:id', async (request, reply) => {
      const user = request.requireUser();
      const { id } = request.params as { id: string };
      const body = UpdateStackBody.parse(request.body);
      // Renaming, re-describing or re-emojiing your own stack is free; only
      // *publishing* one is Pro. Both arrive here, so the check has to wait for
      // the parsed body rather than sit in a preHandler. Setting visibility back
      // to PRIVATE stays open — a Free account must always be able to unpublish.
      const publishing = body.visibility !== undefined && body.visibility !== 'PRIVATE';
      if (publishing && lacksPlan(opts.config, user, 'PAID')) {
        return reply.status(403).send({ error: 'upgrade_required', requiredPlan: 'PAID' });
      }
      return withNotFound(reply, () => updateStack(deps, user.id, id, body));
    });

    app.delete('/stacks/:id', async (request, reply) => {
      const user = request.requireUser();
      const { id } = request.params as { id: string };
      return withNotFound(reply, async () => {
        await deleteStack(deps, user.id, id);
        return reply.status(204).send();
      });
    });

    app.post('/stacks/:id/items', async (request, reply) => {
      const user = request.requireUser();
      const { id } = request.params as { id: string };
      const body = AddStackItemBody.parse(request.body);
      return withNotFound(reply, async () =>
        reply.status(201).send(await addStackItem(deps, user.id, id, body)),
      );
    });

    app.delete('/stacks/:id/items/:itemId', async (request, reply) => {
      const user = request.requireUser();
      const { id, itemId } = request.params as { id: string; itemId: string };
      return withNotFound(reply, () => removeStackItem(deps, user.id, id, itemId));
    });

    app.patch('/stacks/:id/items/reorder', async (request, reply) => {
      const user = request.requireUser();
      const { id } = request.params as { id: string };
      const body = ReorderStackItemsBody.parse(request.body);
      return withNotFound(reply, () => reorderStackItems(deps, user.id, id, body.itemIds));
    });

    app.post('/stacks/:id/subscribe', async (request, reply) => {
      const user = request.requireUser();
      const { id } = request.params as { id: string };
      return withNotFound(reply, () => subscribeToStack(subscribeDeps, user.id, id));
    });

    app.post('/stacks/:id/save', proOnly, async (request, reply) => {
      const user = request.requireUser();
      const { id } = request.params as { id: string };
      return withNotFound(reply, () => saveStack(deps, user.id, id));
    });

    // Unsaving stays open on purpose: a lapsed Pro account must be able to clear
    // a shelf it can no longer add to, and this can only ever remove a row.
    app.delete('/stacks/:id/save', async (request, reply) => {
      const user = request.requireUser();
      const { id } = request.params as { id: string };
      return withNotFound(reply, () => unsaveStack(deps, user.id, id));
    });

    // ── Public (shareable) endpoints — reachable by token, no auth for reads ──

    app.get('/stack/:token', async (request, reply) => {
      const { token } = request.params as { token: string };
      return withNotFound(reply, () => getPublicStack(deps, token));
    });

    // Subscribe to a shared stack (auth required — logged-out callers get 401
    // and the client routes them to signup with the stack stashed).
    app.post('/stack/:token/subscribe', async (request, reply) => {
      const user = request.requireUser();
      const { token } = request.params as { token: string };
      return withNotFound(reply, () => subscribeToPublicStack(subscribeDeps, user.id, token));
    });

    app.get('/stack/:token/og.svg', async (request, reply) => {
      const { token } = request.params as { token: string };
      try {
        const meta = await fetchStackMetadata(deps, token);
        reply.header('Content-Type', 'image/svg+xml; charset=utf-8');
        reply.header('Cache-Control', 'public, max-age=600, s-maxage=86400');
        return reply.send(buildStackOgSvg(meta));
      } catch (err) {
        if (err instanceof StackNotFoundError) {
          return reply.status(404).send({ error: 'NotFound', statusCode: 404 });
        }
        throw err;
      }
    });

    app.get('/stack/:token/preview', async (request, reply) => {
      const { token } = request.params as { token: string };
      try {
        const meta = await fetchStackMetadata(deps, token);
        const apiBaseUrl = `${request.protocol}://${request.hostname}`;
        const html = buildStackPreviewHtml({
          meta,
          token,
          publicBaseUrl: opts.webOrigin ?? apiBaseUrl,
          apiBaseUrl,
        });
        reply.header('Content-Type', 'text/html; charset=utf-8');
        reply.header('Cache-Control', 'public, max-age=600, s-maxage=86400');
        return reply.send(html);
      } catch (err) {
        if (err instanceof StackNotFoundError) {
          return reply.status(404).type('text/html').send('<h1>Not found</h1>');
        }
        throw err;
      }
    });
  };
}
