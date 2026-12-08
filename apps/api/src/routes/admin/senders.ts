import type { PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../../config.js';
import { RegisterMasterSenderBody } from '../../schemas/master-subscription.js';
import {
  listMasterSenders,
  registerMasterSender,
} from '../../services/master-subscription-service.js';

export interface AdminSendersRoutesOptions {
  prisma: PrismaClient;
  config: Config;
}

function requireAdmin(request: FastifyRequest, reply: FastifyReply): { id: string } | null {
  const user = request.requireUser();
  if (!user.isAdmin) {
    reply.status(403).send({ error: 'Forbidden', message: 'Admin only' });
    return null;
  }
  return { id: user.id };
}

/**
 * Admin/internal onboarding: register a sender Nevarro carries via the master
 * ingest address and record the master subscription + its sentinel name.
 */
export function adminSendersRoutes(opts: AdminSendersRoutesOptions): FastifyPluginAsync {
  return async (app) => {
    const deps = { prisma: opts.prisma };

    app.get('/admin/senders', async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      return { items: await listMasterSenders(deps) };
    });

    app.post('/admin/senders', async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      const body = RegisterMasterSenderBody.parse(request.body);

      const sentinelFirstName = body.sentinelFirstName ?? opts.config.SENTINEL_FIRST_NAME;
      if (!sentinelFirstName) {
        return reply.status(400).send({
          error: 'BadRequest',
          message: 'No sentinelFirstName provided and SENTINEL_FIRST_NAME is not configured.',
        });
      }
      const sentinelLastName = body.sentinelLastName ?? opts.config.SENTINEL_LAST_NAME;

      const result = await registerMasterSender(deps, {
        fromEmail: body.fromEmail,
        fromName: body.fromName,
        ...(body.domain ? { domain: body.domain } : {}),
        sentinelFirstName,
        ...(sentinelLastName ? { sentinelLastName } : {}),
      });
      return reply.status(201).send(result);
    });
  };
}
