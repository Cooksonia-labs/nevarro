/**
 * What Ask has learned about the reader — read and delete.
 *
 *   GET    /ask/memories      everything Ask remembers about you
 *   DELETE /ask/memories/:id  forget one
 *   DELETE /ask/memories      forget everything
 *
 * Separate from `ask.ts`, which is about conversations.
 *
 * There is deliberately **no POST or PATCH**. Letting a reader hand-author or
 * edit a derived fact is a much larger product surface than this warrants —
 * delete-and-let-it-relearn is the honest primitive, and it means the list a
 * reader sees is always genuinely what the model was told.
 *
 * Storing derived facts about a person without showing them the list is the
 * part that would be wrong, so this ships with the distillation, not after it.
 */
import type { PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync } from 'fastify';

export interface AskMemoryRoutesOptions {
  prisma: PrismaClient;
}

export function askMemoryRoutes(opts: AskMemoryRoutesOptions): FastifyPluginAsync {
  return async (app) => {
    const { prisma } = opts;

    app.get('/ask/memories', async (request, reply) => {
      const user = request.requireUser();
      const rows = await prisma.askMemory.findMany({
        where: { userId: user.id },
        orderBy: { updatedAt: 'desc' },
        // `key` is deliberately absent: it is an internal dedupe identity, not
        // something to explain to a reader, and it is never rendered.
        select: { id: true, kind: true, value: true, createdAt: true, updatedAt: true },
      });
      return reply.send({
        memories: rows.map((m) => ({
          id: m.id,
          kind: m.kind,
          value: m.value,
          createdAt: m.createdAt.toISOString(),
          updatedAt: m.updatedAt.toISOString(),
        })),
      });
    });

    app.delete('/ask/memories/:id', async (request, reply) => {
      const user = request.requireUser();
      const { id } = request.params as { id: string };
      // Ownership lives in the `where`, not in a preceding read — there is no
      // window between the check and the delete, and no IDOR. 404 rather than
      // 403 for someone else's id, matching the conversation routes: a wrong
      // guess must not confirm the row exists.
      const result = await prisma.askMemory.deleteMany({ where: { id, userId: user.id } });
      if (result.count === 0) {
        return reply.status(404).send({ error: 'NotFound', message: 'Memory not found' });
      }
      return reply.status(204).send();
    });

    app.delete('/ask/memories', async (request, reply) => {
      const user = request.requireUser();
      await prisma.askMemory.deleteMany({ where: { userId: user.id } });
      return reply.status(204).send();
    });
  };
}
