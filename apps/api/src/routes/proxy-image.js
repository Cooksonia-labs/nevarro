import { fetchPublicUrl, NetGuardError } from '../utils/net-guard.js';

const FETCH_TIMEOUT_MS = 10_000;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/**
 * GET /proxy/image?url={encoded} — fetches a newsletter image server-side
 * so the reading view never talks to sender infrastructure directly (no
 * IP / UA leakage to trackers). Outbound requests go through the net-guard:
 * http(s) only, public hosts only (DNS-validated), every redirect hop
 * re-checked. Only image/* responses, capped at 5MB.
 *
 * @param {object} [opts]
 * @param {typeof fetch} [opts.fetchImpl]
 * @param {import('node:dns/promises').lookup} [opts.lookup]
 * @returns {import('fastify').FastifyPluginAsync}
 */
/**
 * Drain a response body into a Buffer, giving up as soon as it exceeds `max`.
 * Returns null when the cap is passed, having cancelled the stream so we stop
 * paying for bytes we've already decided to throw away.
 *
 * @param {Response} upstream
 * @param {number} max
 * @returns {Promise<Buffer | null>}
 */
async function readCapped(upstream, max) {
  const reader = upstream.body?.getReader();
  // No body to read (204, HEAD-like response) — nothing to serve.
  if (!reader) return Buffer.alloc(0);

  /** @type {Uint8Array[]} */
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export function proxyImageRoutes(opts = {}) {
  return async (app) => {
    app.get('/proxy/image', async (request, reply) => {
      const rawUrl = /** @type {{ url?: string }} */ (request.query).url;
      if (!rawUrl) {
        return reply.status(400).send({ error: 'Bad Request', message: 'url is required' });
      }

      try {
        new URL(rawUrl);
      } catch {
        return reply.status(400).send({ error: 'Bad Request', message: 'invalid url' });
      }

      /** @type {Response} */
      let upstream;
      try {
        upstream = await fetchPublicUrl(rawUrl, {
          ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
          ...(opts.lookup ? { lookup: opts.lookup } : {}),
          init: {
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
            headers: { accept: 'image/*' },
          },
        });
      } catch (err) {
        if (err instanceof NetGuardError) {
          return reply.status(400).send({ error: 'Bad Request', message: err.message });
        }
        return reply.status(502).send({ error: 'Bad Gateway', message: 'image fetch failed' });
      }

      if (!upstream.ok) {
        return reply.status(502).send({ error: 'Bad Gateway', message: 'upstream error' });
      }
      const contentType = upstream.headers.get('content-type') ?? '';
      if (!contentType.toLowerCase().startsWith('image/')) {
        return reply.status(415).send({ error: 'Unsupported Media Type' });
      }
      // Cheap rejection when the upstream is honest about its size.
      const declaredLength = Number(upstream.headers.get('content-length') ?? 0);
      if (declaredLength > MAX_IMAGE_BYTES) {
        return reply.status(413).send({ error: 'Payload Too Large' });
      }

      // ...but Content-Length is upstream's claim, not a fact, and it may be
      // absent entirely under chunked encoding. Reading with `arrayBuffer()`
      // and checking the length afterwards means a host that lies (or simply
      // never stops sending) gets to allocate unbounded memory in this process
      // before anyone objects — on an unauthenticated route. Count while
      // reading and hang up the moment the cap is passed.
      const body = await readCapped(upstream, MAX_IMAGE_BYTES);
      if (body === null) {
        return reply.status(413).send({ error: 'Payload Too Large' });
      }

      return reply
        .header('content-type', contentType)
        .header('cache-control', 'public, max-age=86400, immutable')
        .header('x-content-type-options', 'nosniff')
        .send(body);
    });
  };
}
