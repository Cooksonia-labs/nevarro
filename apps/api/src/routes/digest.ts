import type { PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync } from 'fastify';
import type { Config } from '../config.js';
import { UpdateDigestPreferenceBody } from '../schemas/digest.js';
import {
  InvalidTimezoneError,
  buildDigestPreview,
  getDigestPreference,
  updateDigestPreference,
} from '../services/digest-service.js';
import { buildSavedDigestPreview } from '../services/saved-digest-service.js';
import { fetchTrendScores } from '../services/recommendations/trends.js';

export interface DigestRoutesOptions {
  prisma: PrismaClient;
  config: Config;
}

export function digestRoutes(opts: DigestRoutesOptions): FastifyPluginAsync {
  return async (app) => {
    const deps = {
      prisma: opts.prisma,
      webOrigin: opts.config.WEB_ORIGIN,
      apiOrigin: opts.config.API_PUBLIC_URL,
    };

    app.get('/settings/digest', async (request) => {
      const user = request.requireUser();
      return getDigestPreference(deps, user);
    });

    app.put('/settings/digest', async (request, reply) => {
      const user = request.requireUser();
      const body = UpdateDigestPreferenceBody.parse(request.body);
      try {
        return await updateDigestPreference(deps, user, body);
      } catch (err) {
        if (err instanceof InvalidTimezoneError) {
          return reply.status(400).send({
            error: 'BadRequest',
            message: err.message,
          });
        }
        throw err;
      }
    });

    app.get('/digest/preview', async (request) => {
      const user = request.requireUser();
      // Fetched here so the preview's footer is built from the same trend
      // signal the sweep will use. Without it the preview would rank the
      // recommendations with `trend: 0` and the sent mail with a real score,
      // so a reader could be shown a footer that the email then contradicts.
      // Best-effort and 1500 ms-capped; degrades to `NO_TRENDS`.
      const trends = await fetchTrendScores({ config: opts.config });
      return buildDigestPreview({ ...deps, trends }, user);
    });

    // The weekly saved-issues email. A separate preview from the one above
    // because it is a separate email, not a mode of the daily digest.
    app.get('/digest/saved/preview', async (request) => {
      const user = request.requireUser();
      return buildSavedDigestPreview(deps, user);
    });
  };
}
