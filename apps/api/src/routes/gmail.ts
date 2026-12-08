import { randomUUID } from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { type Config, isGoogleConfigured } from '../config.js';
import { buildGmailAuthUrl, listNewsletterMessages } from '../services/gmail-client.js';
import { exchangeCodeForTokens } from '../services/google-oauth.js';
import { importNewsletterSenders, summarizeNewsletterSenders } from '../services/gmail-import.js';

const STATE_COOKIE = 'gmail_oauth_state';

export interface GmailRoutesOptions {
  prisma: PrismaClient;
  config: Config;
}

/**
 * One-shot Gmail import: read-only OAuth → detect newsletter senders → create
 * Nevarro senders + subscriptions. No tokens are persisted and Gmail is never
 * modified. Gated on the Google OAuth credentials (503 until configured).
 */
export function gmailRoutes(opts: GmailRoutesOptions): FastifyPluginAsync {
  const { config } = opts;
  return async (app) => {
    app.get('/auth/gmail/start', async (request, reply) => {
      const user = request.requireUser();
      if (!isGoogleConfigured(config) || !config.GOOGLE_CLIENT_ID) {
        return reply
          .status(503)
          .send({ error: 'NotConfigured', message: 'Gmail import is not configured.' });
      }
      const state = randomUUID();
      // Bind the state to the user so the callback doesn't depend on the session
      // cookie surviving the cross-site redirect from Google.
      reply.setCookie(STATE_COOKIE, `${state}:${user.id}`, {
        httpOnly: true,
        sameSite: 'lax',
        secure: config.COOKIE_SECURE,
        path: '/',
        maxAge: 600,
      });
      return reply.redirect(
        buildGmailAuthUrl({
          clientId: config.GOOGLE_CLIENT_ID,
          redirectUri: config.GMAIL_REDIRECT_URI,
          state,
        }),
      );
    });

    app.get('/auth/gmail/callback', async (request, reply) => {
      const back = (params: string) => reply.redirect(`${config.WEB_ORIGIN}/inbox?${params}`);
      if (!isGoogleConfigured(config) || !config.GOOGLE_CLIENT_ID || !config.GOOGLE_CLIENT_SECRET) {
        return reply.status(503).send({ error: 'NotConfigured' });
      }
      const query = request.query as { code?: string; state?: string; error?: string };
      const cookie = request.cookies[STATE_COOKIE];
      reply.clearCookie(STATE_COOKIE, { path: '/' });

      if (query.error || !query.code || !query.state || !cookie) return back('gmail_import=error');
      const [state, userId] = cookie.split(':');
      if (!state || state !== query.state || !userId) return back('gmail_import=error');

      try {
        const tokens = await exchangeCodeForTokens({
          code: query.code,
          clientId: config.GOOGLE_CLIENT_ID,
          clientSecret: config.GOOGLE_CLIENT_SECRET,
          redirectUri: config.GMAIL_REDIRECT_URI,
        });
        if (!tokens.access_token) return back('gmail_import=error');
        const messages = await listNewsletterMessages(tokens.access_token);
        const senders = summarizeNewsletterSenders(messages);
        const result = await importNewsletterSenders({ prisma: opts.prisma }, userId, senders);
        return back(`gmail_import=done&imported=${result.imported}`);
      } catch {
        return back('gmail_import=error');
      }
    });
  };
}
