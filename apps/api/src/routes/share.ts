import type { PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync } from 'fastify';
import { fetchPublicUrl } from '../utils/net-guard.js';
import { createFixedWindowLimiter } from '../utils/fixed-window.js';

/**
 * Ceiling on how many inboxes one account can write into per hour via
 * `POST /shares/:token/send`. Generous for a person sharing with friends,
 * bounded for anything automating it. See F-14 in SECURITY-REVIEW.md (the
 * reference here read F-2 — the demo-seed guard — which is a different finding).
 */
const MAX_SHARE_SENDS_PER_HOUR = 30;
import {
  CreateShareBody,
  EmailShareBody,
  ShareImageQuery,
  ShareTokenParams,
  type CreateShareResponse,
  type PublicShareResponse,
} from '../schemas/share.js';
import {
  DEFAULT_SHARE_EXPIRY_DAYS,
  IssueNotFoundForShareError,
  ShareExpiredError,
  ShareNotFoundError,
  ShareRateLimitError,
  ShareRevokedError,
  buildShareUrl,
  createShare,
  fetchPublicShare,
  fetchShareMetadata,
  findShareForToken,
  listSharesForUser,
  revokeShare,
} from '../services/share-service.js';
import { buildShareOgSvg, buildSharePreviewHtml } from '../services/share-og.js';
import { decodeProxyTarget, encodeProxyTarget, sanitizeShareHtml } from '../services/share-html.js';
import { sendShareEmail, type EmailTransport } from '../services/share-email.js';
import { sendShareToFriend } from '../services/share-direct.js';
import type { SignedUrlSigner } from '../services/r2.js';

export interface ShareRoutesOptions {
  prisma: PrismaClient;
  signer: SignedUrlSigner;
  webOrigin: string;
  htmlUrlTtlSeconds: number;
  emailTransport: EmailTransport;
  emailFromAddress: string;
  fetchImpl?: typeof fetch;
  /** Best-effort "new edition" push hook for in-app share delivery. */
  onIssueCreated?: (userId: string, issueId: string) => void | Promise<void>;
}

const MAX_PROXY_BYTES = 5 * 1024 * 1024;
const PROXY_TIMEOUT_MS = 5_000;

export function shareRoutes(opts: ShareRoutesOptions): FastifyPluginAsync {
  // F-2: `POST /shares/:token/send` writes an edition row directly into another
  // account's inbox. The 20/day ceiling in `share-service` governs *creating* a
  // share, not sending one, and the dedupe only blocks the same edition to the
  // same person — so one token could be fanned to unlimited addresses, each
  // landing attacker-influenced subject/snippet/note in a stranger's inbox.
  // Same fixed-window limiter the inbound webhook routes use.
  const sendLimiter = createFixedWindowLimiter(MAX_SHARE_SENDS_PER_HOUR, 3600);

  return async (app) => {
    app.post('/shares', async (request, reply) => {
      const user = request.requireUser();
      const body = CreateShareBody.parse(request.body);
      try {
        const result = await createShare(opts, user.id, {
          issueId: body.issueId,
          ...(body.expiryDays !== undefined ? { expiryDays: body.expiryDays } : {}),
        });
        const response: CreateShareResponse = {
          token: result.token,
          url: buildShareUrl(opts.webOrigin, result.token),
          expiresAt: result.expiresAt,
          viewCount: result.viewCount,
          expiryDays: body.expiryDays ?? DEFAULT_SHARE_EXPIRY_DAYS,
        };
        return reply.status(201).send(response);
      } catch (err) {
        if (err instanceof IssueNotFoundForShareError) {
          return reply
            .status(404)
            .send({ error: 'NotFound', message: 'Issue not found', statusCode: 404 });
        }
        if (err instanceof ShareRateLimitError) {
          return reply.status(429).send({
            error: 'TooManyRequests',
            message: `Share limit of ${err.limit} per day reached. Try again tomorrow.`,
            statusCode: 429,
          });
        }
        throw err;
      }
    });

    /**
     * The sharer's own list. A share link is a capability handed to someone
     * else; without this the reader had no way to see what they had given out,
     * even though every row already recorded who created it.
     *
     * Registered before `/shares/:token` style routes and after `/shares` POST;
     * it is a static path so ordering against the token routes does not bite,
     * but keep it above them if a `GET /shares/:token` is ever added.
     */
    app.get('/shares', async (request) => {
      const user = request.requireUser();
      return { shares: await listSharesForUser(opts, user.id, opts.webOrigin) };
    });

    /**
     * Kill a link. Scoped to the caller, so this cannot revoke someone else's
     * share, and a token belonging to another user is indistinguishable from
     * one that does not exist.
     */
    app.delete('/shares/:token', async (request, reply) => {
      const user = request.requireUser();
      const params = ShareTokenParams.parse(request.params);
      try {
        const { revokedAt, retractedCopies } = await revokeShare(opts, user.id, params.token);
        return reply.send({ revokedAt, retractedCopies });
      } catch (err) {
        if (err instanceof ShareNotFoundError) {
          return reply
            .status(404)
            .send({ error: 'NotFound', message: 'Share not found', statusCode: 404 });
        }
        throw err;
      }
    });

    app.post('/shares/:token/email', async (request, reply) => {
      const user = request.requireUser();
      const params = ShareTokenParams.parse(request.params);
      const body = EmailShareBody.parse(request.body);
      try {
        const result = await sendShareEmail(
          {
            prisma: opts.prisma,
            transport: opts.emailTransport,
            webOrigin: opts.webOrigin,
            fromAddress: opts.emailFromAddress,
          },
          {
            token: params.token,
            senderUserId: user.id,
            recipientEmail: body.recipientEmail,
            ...(body.personalNote ? { personalNote: body.personalNote } : {}),
          },
        );
        return reply.status(202).send({ to: result.to, subject: result.subject });
      } catch (err) {
        if (err instanceof ShareNotFoundError) {
          return reply.status(404).send({ error: 'NotFound', statusCode: 404 });
        }
        if (err instanceof ShareRevokedError || err instanceof ShareExpiredError) {
          return reply.status(410).send({ error: 'Gone', statusCode: 410 });
        }
        throw err;
      }
    });

    // Unified "send to a friend": in-app delivery for Nevarro users, the
    // share email for everyone else. The 202 body is identical on both
    // paths so the endpoint can't be used to probe which emails have
    // accounts.
    app.post('/shares/:token/send', async (request, reply) => {
      const user = request.requireUser();
      // Keyed on the sender, not the IP: this is an authenticated action and the
      // thing worth bounding is how many inboxes one account can write into.
      if (!sendLimiter.allow(user.id)) {
        return reply
          .status(429)
          .send({ error: 'RateLimited', message: 'Too many shares sent. Try again later.' });
      }
      const params = ShareTokenParams.parse(request.params);
      const body = EmailShareBody.parse(request.body);
      try {
        await sendShareToFriend(
          {
            prisma: opts.prisma,
            transport: opts.emailTransport,
            webOrigin: opts.webOrigin,
            fromAddress: opts.emailFromAddress,
            ...(opts.onIssueCreated ? { onIssueCreated: opts.onIssueCreated } : {}),
          },
          {
            token: params.token,
            senderUserId: user.id,
            recipientEmail: body.recipientEmail,
            ...(body.personalNote ? { personalNote: body.personalNote } : {}),
          },
        );
        return reply.status(202).send({ queued: true });
      } catch (err) {
        if (err instanceof ShareNotFoundError) {
          return reply.status(404).send({ error: 'NotFound', statusCode: 404 });
        }
        if (err instanceof ShareRevokedError || err instanceof ShareExpiredError) {
          return reply.status(410).send({ error: 'Gone', statusCode: 410 });
        }
        throw err;
      }
    });

    app.get('/s/:token', async (request, reply) => {
      const params = ShareTokenParams.parse(request.params);
      try {
        const share = await fetchPublicShare(opts, params.token);
        let html: string;
        try {
          html = await fetchAndSanitiseShareHtml(opts, params.token, share.htmlStorageKey);
        } catch (err) {
          // The share row exists but its stored body is unreachable (e.g. a
          // stranded upload). Surface a clean 404 the ShareView already
          // renders, never a raw 500.
          request.log.error({ err, token: params.token }, 'share body unavailable');
          return reply.status(404).send({
            error: 'NotFound',
            message: 'This shared issue is no longer available',
            statusCode: 404,
          });
        }
        const response: PublicShareResponse = {
          subject: share.subject,
          receivedAt: share.receivedAt,
          sender: share.sender,
          htmlBody: html,
          viewCount: share.viewCount,
        };
        reply.header(
          'Content-Security-Policy',
          "default-src 'none'; frame-ancestors 'self'; base-uri 'none'",
        );
        reply.header('X-Content-Type-Options', 'nosniff');
        reply.header('Referrer-Policy', 'no-referrer');
        return reply.send(response);
      } catch (err) {
        if (err instanceof ShareNotFoundError) {
          return reply
            .status(404)
            .send({ error: 'NotFound', message: 'Share not found', statusCode: 404 });
        }
        if (err instanceof ShareRevokedError) {
          return reply
            .status(410)
            .send({ error: 'Gone', message: 'This share link was revoked', statusCode: 410 });
        }
        if (err instanceof ShareExpiredError) {
          return reply
            .status(410)
            .send({ error: 'Gone', message: 'This share link has expired', statusCode: 410 });
        }
        throw err;
      }
    });

    app.get('/shares/:token/og.svg', async (request, reply) => {
      const params = ShareTokenParams.parse(request.params);
      try {
        const meta = await fetchShareMetadata(opts, params.token);
        const svg = buildShareOgSvg(meta);
        // The subject and sender are immutable, but the share's *liveness* is
        // not: revocation has to be able to take this down. A 24h shared-cache
        // TTL would keep a revoked link's metadata publicly readable for a day
        // after the owner killed it.
        //
        // `api.` is DNS-only today (deliberately — the Cloudflare proxy would
        // add a second hop and break the `trustProxy: 1` pin), so there is no
        // shared cache to honour `s-maxage` and the old value was inert. That
        // is a deployment property, not a code one: the moment `api.` goes
        // behind the proxy (tracked in followups/cloudflare-proxy-api-trustproxy.md)
        // the long TTL would silently re-open revocation. Five minutes keeps
        // crawler re-fetches cheap without outliving a revocation by much.
        reply.header('Content-Type', 'image/svg+xml; charset=utf-8');
        reply.header('Cache-Control', 'public, max-age=300, s-maxage=300');
        return reply.send(svg);
      } catch (err) {
        if (err instanceof ShareNotFoundError) {
          return reply.status(404).send({ error: 'NotFound', statusCode: 404 });
        }
        if (err instanceof ShareRevokedError || err instanceof ShareExpiredError) {
          return reply.status(410).send({ error: 'Gone', statusCode: 410 });
        }
        throw err;
      }
    });

    app.get('/shares/:token/preview', async (request, reply) => {
      const params = ShareTokenParams.parse(request.params);
      try {
        const meta = await fetchShareMetadata(opts, params.token);
        const apiBaseUrl = `${request.protocol}://${request.hostname}`;
        const html = buildSharePreviewHtml({
          meta,
          token: params.token,
          publicBaseUrl: opts.webOrigin,
          apiBaseUrl,
        });
        reply.header('Content-Type', 'text/html; charset=utf-8');
        // Same reasoning as og.svg above: revocation has to be able to take
        // this down, so the shared-cache TTL cannot outlive it by a day.
        reply.header('Cache-Control', 'public, max-age=300, s-maxage=300');
        return reply.send(html);
      } catch (err) {
        if (err instanceof ShareNotFoundError) {
          return reply.status(404).type('text/html').send('<h1>Not found</h1>');
        }
        if (err instanceof ShareRevokedError) {
          return reply.status(410).type('text/html').send('<h1>Link revoked</h1>');
        }
        if (err instanceof ShareExpiredError) {
          return reply.status(410).type('text/html').send('<h1>Link expired</h1>');
        }
        throw err;
      }
    });

    app.get('/s/:token/images', async (request, reply) => {
      const params = ShareTokenParams.parse(request.params);
      const query = ShareImageQuery.parse(request.query);

      try {
        await findShareForToken(opts, params.token);
      } catch (err) {
        if (err instanceof ShareNotFoundError) {
          return reply.status(404).send({ error: 'NotFound', statusCode: 404 });
        }
        if (err instanceof ShareRevokedError || err instanceof ShareExpiredError) {
          return reply.status(410).send({ error: 'Gone', statusCode: 410 });
        }
        throw err;
      }

      const target = decodeProxyTarget(query.u);
      if (!target) {
        return reply.status(400).send({ error: 'BadRequest', statusCode: 400 });
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), PROXY_TIMEOUT_MS);
      try {
        // `?u=` is base64url-decoded and checked only for an http(s) prefix —
        // it carries no signature and no relationship to the share token, so
        // `findShareForToken` above proves nothing about it. Since anyone can
        // mint a token via `POST /shares`, this endpoint then needs no session
        // at all: an unauthenticated request to arbitrary hosts from the API's
        // network position. The distinct 400/415/502/timeout responses make it
        // an internal port scanner even where the body is withheld.
        //
        // Same guard the sibling `/proxy/image` route uses — private and
        // link-local ranges rejected after DNS resolution, and every redirect
        // hop re-validated instead of blindly followed.
        const upstream = await fetchPublicUrl(target, {
          ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
          init: {
            signal: controller.signal,
            headers: { 'User-Agent': 'Nevarro-Image-Proxy/1.0' },
          },
        });
        if (!upstream.ok || !upstream.body) {
          return reply.status(502).send({ error: 'BadGateway', statusCode: 502 });
        }
        const contentType = upstream.headers.get('content-type') ?? 'application/octet-stream';
        if (!/^image\//i.test(contentType)) {
          return reply.status(415).send({ error: 'UnsupportedMediaType', statusCode: 415 });
        }
        const contentLength = upstream.headers.get('content-length');
        if (contentLength && Number(contentLength) > MAX_PROXY_BYTES) {
          return reply.status(413).send({ error: 'PayloadTooLarge', statusCode: 413 });
        }

        const buffer = await readWithLimit(upstream.body, MAX_PROXY_BYTES);
        if (!buffer) {
          return reply.status(413).send({ error: 'PayloadTooLarge', statusCode: 413 });
        }

        reply.header('Content-Type', contentType);
        reply.header('Cache-Control', 'public, max-age=86400, immutable');
        reply.header('Referrer-Policy', 'no-referrer');
        return reply.send(buffer);
      } catch (err) {
        request.log.warn({ err, target }, 'share image proxy failed');
        return reply.status(502).send({ error: 'BadGateway', statusCode: 502 });
      } finally {
        clearTimeout(timer);
      }
    });
  };
}

async function fetchAndSanitiseShareHtml(
  opts: ShareRoutesOptions,
  token: string,
  htmlStorageKey: string,
): Promise<string> {
  const signed = await opts.signer.signGet(htmlStorageKey, opts.htmlUrlTtlSeconds);
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const res = await fetchImpl(signed.url);
  if (!res.ok) {
    throw new Error(`Failed to fetch issue HTML (${res.status})`);
  }
  const raw = await res.text();
  const safeToken = encodeURIComponent(token);
  return sanitizeShareHtml(raw, {
    imageProxy: (original) => `/s/${safeToken}/images?u=${encodeProxyTarget(original)}`,
  });
}

async function readWithLimit(
  body: ReadableStream<Uint8Array>,
  limit: number,
): Promise<Buffer | null> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}
