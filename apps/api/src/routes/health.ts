import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync } from 'fastify';

const here = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(resolve(here, '../../package.json'), 'utf-8')) as {
  version: string;
};

export interface HealthRoutesOptions {
  prisma: PrismaClient;
}

/**
 * Two endpoints, deliberately different.
 *
 * `/health` is **liveness** — is this process running? It stays cheap and
 * dependency-free on purpose: a platform that restarts the container whenever
 * Postgres blips turns a database hiccup into a restart loop.
 *
 * `/ready` is **readiness** — can this process actually serve traffic? It pings
 * the database, so an instance whose DB is gone reports unhealthy and can be
 * pulled from rotation.
 *
 * Before this there was only `/health`, returning 200 unconditionally with no
 * check of anything — while both the Dockerfile HEALTHCHECK and Railway pointed
 * at it. An API with a dead Postgres reported healthy and stayed in rotation
 * serving 500s. **Point the platform's healthcheck at `/ready`.**
 */
export function healthRoutes(opts: HealthRoutesOptions): FastifyPluginAsync {
  return async (app) => {
    app.get('/health', async () => ({
      status: 'ok' as const,
      version: pkg.version,
      uptime: process.uptime(),
    }));

    app.get('/ready', async (_request, reply) => {
      const checks: Record<string, 'ok' | 'fail'> = {};

      try {
        // The cheapest round-trip that proves the connection is actually live.
        await opts.prisma.$queryRaw`SELECT 1`;
        checks.database = 'ok';
      } catch (err) {
        app.log.error({ err }, 'readiness: database check failed');
        checks.database = 'fail';
      }

      const ready = Object.values(checks).every((v) => v === 'ok');
      return reply.code(ready ? 200 : 503).send({
        status: ready ? ('ok' as const) : ('degraded' as const),
        version: pkg.version,
        uptime: process.uptime(),
        checks,
      });
    });
  };
}
