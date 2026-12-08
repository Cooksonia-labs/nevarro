import type { PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { CreateEditorialPickBody, UpdateEditorialPickBody } from '../../schemas/recommendations.js';
import {
  EditorialPickNotFoundError,
  SenderNotFoundError,
  createEditorialPick,
  deleteEditorialPick,
  listEditorialPicks,
  updateEditorialPick,
} from '../../services/recommendations/editorial.js';

export interface AdminEditorialRoutesOptions {
  prisma: PrismaClient;
}

function requireAdmin(request: FastifyRequest, reply: FastifyReply): { id: string } | null {
  const user = request.requireUser();
  if (!user.isAdmin) {
    reply.status(403).send({ error: 'Forbidden', message: 'Admin only' });
    return null;
  }
  return { id: user.id };
}

export function adminEditorialRoutes(opts: AdminEditorialRoutesOptions): FastifyPluginAsync {
  return async (app) => {
    app.get('/admin/editorial', async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      const items = await listEditorialPicks(opts);
      return { items };
    });

    app.post('/admin/editorial', async (request, reply) => {
      const admin = requireAdmin(request, reply);
      if (!admin) return reply;
      const body = CreateEditorialPickBody.parse(request.body);
      try {
        const pick = await createEditorialPick(opts, admin.id, {
          senderId: body.senderId,
          blurb: body.blurb,
          ...(body.position !== undefined ? { position: body.position } : {}),
          ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
        });
        return reply.status(201).send(pick);
      } catch (err) {
        if (err instanceof SenderNotFoundError) {
          return reply.status(404).send({ error: 'NotFound', message: 'Sender not found' });
        }
        throw err;
      }
    });

    app.patch('/admin/editorial/:id', async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      const { id } = request.params as { id: string };
      const body = UpdateEditorialPickBody.parse(request.body);
      try {
        const pick = await updateEditorialPick(opts, id, {
          ...(body.blurb !== undefined ? { blurb: body.blurb } : {}),
          ...(body.position !== undefined ? { position: body.position } : {}),
          ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
        });
        return pick;
      } catch (err) {
        if (err instanceof EditorialPickNotFoundError) {
          return reply.status(404).send({ error: 'NotFound', message: 'Pick not found' });
        }
        throw err;
      }
    });

    app.delete('/admin/editorial/:id', async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      const { id } = request.params as { id: string };
      try {
        await deleteEditorialPick(opts, id);
        return reply.status(204).send();
      } catch (err) {
        if (err instanceof EditorialPickNotFoundError) {
          return reply.status(404).send({ error: 'NotFound', message: 'Pick not found' });
        }
        throw err;
      }
    });
  };
}
