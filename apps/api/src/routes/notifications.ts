import { readableEditionWhere } from '../services/issues-service.js';
import type { PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync } from 'fastify';
import type { Config } from '../config.js';
import { requirePlan } from '../core/plan-guard.js';
import {
  RegisterPushTokenBody,
  UnregisterPushTokenBody,
  UpdateNotificationPreferenceBody,
  WebPushSubscribeBody,
  WebPushUnsubscribeBody,
} from '../schemas/notifications.js';
import {
  getNotificationPreference,
  registerPushToken,
  unregisterPushToken,
  updateNotificationPreference,
} from '../services/notifications-service.js';
import {
  deleteSubscription,
  getVapid,
  isAllowedPushEndpoint,
  saveSubscription,
  sendToUser,
} from '../services/web-push-service.js';

export interface NotificationsRoutesOptions {
  prisma: PrismaClient;
  config: Config;
}

export function notificationsRoutes(opts: NotificationsRoutesOptions): FastifyPluginAsync {
  return async (app) => {
    const deps = { prisma: opts.prisma };
    const webPush = { prisma: opts.prisma, config: opts.config };
    const proOnly = { preHandler: [requirePlan(opts.config, 'PAID')] };

    app.get('/settings/notifications', async (request) => {
      const user = request.requireUser();
      return getNotificationPreference(deps, user.id);
    });

    app.put('/settings/notifications', async (request) => {
      const user = request.requireUser();
      const body = UpdateNotificationPreferenceBody.parse(request.body);
      return updateNotificationPreference(deps, user.id, body);
    });

    app.post('/push/register', async (request, reply) => {
      const user = request.requireUser();
      const body = RegisterPushTokenBody.parse(request.body);
      await registerPushToken(deps, user.id, body);
      return reply.status(204).send();
    });

    app.post('/push/unregister', async (request, reply) => {
      const user = request.requireUser();
      const body = UnregisterPushTokenBody.parse(request.body);
      await unregisterPushToken(deps, user.id, body.token);
      return reply.status(204).send();
    });

    // --- Browser Web Push (VAPID) --------------------------------------------

    // The VAPID public key the browser needs as `applicationServerKey`. 503s
    // until a keypair is configured, so the web client can hide the feature.
    app.get('/push/web/key', async (_request, reply) => {
      const vapid = getVapid(opts.config);
      if (!vapid) return reply.status(503).send({ error: 'Web push is not configured' });
      return { publicKey: vapid.publicKey };
    });

    // Pro. Only *arming* a browser is gated — unsubscribe below stays open so a
    // lapsed account can always stop notifications it can no longer re-enable.
    app.post('/push/web/subscribe', proOnly, async (request, reply) => {
      const user = request.requireUser();
      const body = WebPushSubscribeBody.parse(request.body);
      // SSRF guard: only accept endpoints on known push-service hosts.
      if (!isAllowedPushEndpoint(body.endpoint)) {
        return reply.status(400).send({ error: 'Unsupported push endpoint' });
      }
      await saveSubscription(webPush, user.id, body);
      return reply.status(204).send();
    });

    app.post('/push/web/unsubscribe', async (request, reply) => {
      const user = request.requireUser();
      const body = WebPushUnsubscribeBody.parse(request.body);
      await deleteSubscription(webPush, user.id, body.endpoint);
      return reply.status(204).send();
    });

    // Demo/diagnostic: push a "tickle" to this user's browsers right now, so the
    // notification flow can be verified without waiting for a real inbound issue.
    app.post('/push/web/test', async (request, reply) => {
      const user = request.requireUser();
      if (!getVapid(opts.config)) {
        return reply.status(503).send({ error: 'Web push is not configured' });
      }
      const sent = await sendToUser(webPush, user.id);
      return { sent };
    });

    // What the service worker renders on a (payload-less) push: the newest
    // unread issue in the user's inbox. `issue: null` => show a generic message.
    app.get('/notifications/latest', async (request) => {
      const user = request.requireUser();
      const subs = await opts.prisma.subscription.findMany({
        where: { userId: user.id, status: 'ACTIVE' },
        select: { senderId: true },
      });
      const senderIds = subs.map((s) => s.senderId);
      if (senderIds.length === 0) return { issue: null };

      const issue = await opts.prisma.newsletterIssue.findFirst({
        // Subscribed-to-the-sender is not enough: a personalized edition belongs
        // to one reader, and without this the "latest" surfaced here is whoever's
        // copy happened to arrive most recently. F-1 in SECURITY-REVIEW.md.
        where: {
          senderId: { in: senderIds },
          events: { none: { userId: user.id } },
          ...readableEditionWhere(user.id),
        },
        orderBy: { receivedAt: 'desc' },
        select: { id: true, subject: true, sender: { select: { fromName: true } } },
      });
      if (!issue) return { issue: null };
      return {
        issue: { id: issue.id, subject: issue.subject, sender: issue.sender.fromName },
      };
    });
  };
}
