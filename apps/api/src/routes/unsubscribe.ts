import type { PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import type { Config } from '../config.js';
import { suppress } from '../services/email-suppression.js';
import { verifyUnsubscribeToken } from '../services/unsubscribe-token.js';

export interface UnsubscribeRoutesOptions {
  prisma: PrismaClient;
  config: Config;
}

type UnsubscribeOutcome = 'ok' | 'not-configured' | 'invalid';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function confirmationPage(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title></head><body style="margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#fafaf9;color:#1c1917;"><div style="max-width:480px;margin:64px auto;padding:32px;background:#fff;border:1px solid #e7e5e4;border-radius:8px;text-align:center;"><h1 style="font-size:18px;margin:0 0 12px;">${escapeHtml(title)}</h1><p style="font-size:14px;line-height:1.55;margin:0;color:#44403c;">${escapeHtml(body)}</p></div></body></html>`;
}

/**
 * Public, session-less unsubscribe. The signed token *is* the authorization,
 * so neither GET (human link) nor POST (RFC 8058 one-click) needs a cookie.
 * Returns 503 until EMAIL_UNSUBSCRIBE_SECRET is configured.
 */
export function unsubscribeRoutes(opts: UnsubscribeRoutesOptions): FastifyPluginAsync {
  return async (app) => {
    // RFC 8058 mail clients POST `List-Unsubscribe=One-Click` as
    // `application/x-www-form-urlencoded`. Fastify only ships JSON and plain-text
    // parsers, and a content type with no parser is rejected with **415 before
    // the handler runs** — so every conforming one-click unsubscribe failed, and
    // it failed identically whether or not the endpoint was configured.
    //
    // The parser is registered here rather than globally on purpose: Fastify
    // scopes content-type parsers to the plugin that adds them, so this cannot
    // change how any sibling route sees a body. (`routes/auth.ts` registers its
    // own for Apple's callback, which is why it never covered this one.)
    //
    // Never reject on a malformed body. The token in the query string is the
    // authorization; the body is a formality, and a parse error here would turn
    // a real unsubscribe click into an error page.
    app.addContentTypeParser(
      'application/x-www-form-urlencoded',
      { parseAs: 'string' },
      (_request, body, done) => {
        try {
          done(null, Object.fromEntries(new URLSearchParams(String(body))));
        } catch {
          done(null, {});
        }
      },
    );

    async function applyUnsubscribe(token: string | undefined): Promise<UnsubscribeOutcome> {
      const secret = opts.config.EMAIL_UNSUBSCRIBE_SECRET;
      if (!secret) return 'not-configured';

      const payload = token ? verifyUnsubscribeToken(secret, token) : null;
      if (!payload) return 'invalid';

      await suppress({ prisma: opts.prisma }, { email: payload.email, reason: 'UNSUBSCRIBE' });
      return 'ok';
    }

    function readToken(query: unknown): string | undefined {
      if (typeof query === 'object' && query !== null && 'token' in query) {
        const token = (query as { token?: unknown }).token;
        if (typeof token === 'string') return token;
      }
      return undefined;
    }

    // RFC 8058 one-click. Mail clients POST `List-Unsubscribe=One-Click` to the
    // List-Unsubscribe URL (token in the query string). Respond JSON.
    app.post('/unsubscribe', async (request, reply) => {
      const outcome = await applyUnsubscribe(readToken(request.query));
      return sendJson(reply, outcome);
    });

    // Human-facing link — renders a small confirmation page.
    app.get('/unsubscribe', async (request, reply) => {
      const outcome = await applyUnsubscribe(readToken(request.query));
      reply.header('content-type', 'text/html; charset=utf-8');
      switch (outcome) {
        case 'ok':
          return reply
            .status(200)
            .send(
              confirmationPage(
                'You’re unsubscribed',
                'You won’t receive any more of these emails.',
              ),
            );
        case 'not-configured':
          return reply
            .status(503)
            .send(confirmationPage('Unavailable', 'Unsubscribe is not configured yet.'));
        case 'invalid':
          return reply
            .status(400)
            .send(confirmationPage('Invalid link', 'This unsubscribe link is invalid or expired.'));
      }
    });
  };
}

function sendJson(reply: FastifyReply, outcome: UnsubscribeOutcome): FastifyReply {
  switch (outcome) {
    case 'ok':
      return reply.status(200).send({ status: 'unsubscribed' });
    case 'not-configured':
      return reply.status(503).send({ error: 'Unsubscribe not configured' });
    case 'invalid':
      return reply.status(400).send({ error: 'Invalid or expired token' });
  }
}
