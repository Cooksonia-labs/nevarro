import type { FastifyPluginAsync } from 'fastify';
import { resolveGeoLanguage } from '../services/geo-language.js';

/**
 * `GET /geo` — the visitor's country + its dominant language, resolved from the
 * edge-injected country header (Cloudflare's `CF-IPCountry`; other CDNs' headers
 * are accepted as fallbacks). Public, unauthenticated, and never fails: absent
 * or unknown headers just return nulls so the client falls back to the browser
 * language. No IP is stored or logged — only the coarse country code the edge
 * already computed. Short-cached; the answer is stable per client.
 */
export const geoRoutes: FastifyPluginAsync = async (app) => {
  app.get('/geo', async (request, reply) => {
    const h = request.headers;
    const raw =
      (h['cf-ipcountry'] as string | undefined) ??
      (h['x-vercel-ip-country'] as string | undefined) ??
      (h['x-country-code'] as string | undefined);
    reply.header('Cache-Control', 'public, max-age=3600');
    return resolveGeoLanguage(raw);
  });
};
