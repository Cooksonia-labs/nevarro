import type { PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync } from 'fastify';
import { CreateClipBody, CreateClipByUrlBody } from '../schemas/clips.js';
import { ClipFetchError, createClip, fetchAndCreateClip } from '../services/clips-service.js';
import type { SignedUrlSigner } from '../services/r2.js';

export interface ClipsRoutesOptions {
  prisma: PrismaClient;
  signer: SignedUrlSigner;
  /** Absolute base for the image proxy, threaded through to the sanitizer. */
  proxyBase?: string;
  onIssueCreated?: (userId: string, issueId: string) => void | Promise<void>;
  /** Test seam for `POST /clips/by-url`; production uses the guarded fetch. */
  fetchImpl?: typeof fetch;
}

export function clipsRoutes(opts: ClipsRoutesOptions): FastifyPluginAsync {
  return async (app) => {
    app.post('/clips', async (request, reply) => {
      const user = request.requireUser();
      const body = CreateClipBody.parse(request.body);
      const clip = await createClip(opts, user.id, body);
      return reply.status(201).send(clip);
    });

    app.post('/clips/by-url', async (request, reply) => {
      const user = request.requireUser();
      const body = CreateClipByUrlBody.parse(request.body);
      try {
        const clip = await fetchAndCreateClip(opts, user.id, body.url);
        return reply.status(201).send(clip);
      } catch (err) {
        if (err instanceof ClipFetchError) {
          return reply.status(err.status).send({ error: 'ClipFetchFailed', message: err.message });
        }
        throw err;
      }
    });
  };
}
