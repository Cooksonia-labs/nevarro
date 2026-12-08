import type { PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { computeVerdict } from '../services/extension-verdict.js';

const VerdictBody = z
  .object({
    kind: z.enum(['site', 'mail']),
    domain: z.string().min(1).max(255).optional(),
    senderEmail: z.string().email().max(320).optional(),
  })
  .refine((b) => (b.kind === 'site' ? !!b.domain : !!b.senderEmail), {
    message: 'site requires domain; mail requires senderEmail',
  });

export interface ExtensionRoutesOptions {
  prisma: PrismaClient;
}

export function extensionRoutes(opts: ExtensionRoutesOptions): FastifyPluginAsync {
  return async (app) => {
    app.post('/extension/verdict', async (request) => {
      const user = request.requireUser();
      const body = VerdictBody.parse(request.body);
      return computeVerdict({ prisma: opts.prisma }, user.id, {
        kind: body.kind,
        ...(body.domain ? { domain: body.domain } : {}),
        ...(body.senderEmail ? { senderEmail: body.senderEmail } : {}),
      });
    });
  };
}
