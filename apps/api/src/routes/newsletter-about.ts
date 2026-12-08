import type { FastifyPluginAsync } from 'fastify';
import { NewsletterAboutQuery } from '../schemas/newsletter-about.js';
import {
  AboutCache,
  fetchNewsletterAbout,
  type NewsletterAbout,
} from '../services/newsletter-about.js';

export interface NewsletterAboutRoutesOptions {
  /** Injectable for tests; defaults to a fresh in-process cache. */
  cache?: AboutCache;
}

/**
 * The "about this newsletter" enrichment used by the discovery info card. It
 * hovers open on every result, so the response is a discriminated status rather
 * than an error: the card degrades to the catalog facts it already has when
 * there's no confident Wikipedia match or the lookup hiccups (`unavailable`),
 * and only shows the richer blurb on `ok`. The source is free (Wikipedia), so
 * there's no "unconfigured" state — the lookup is always attempted.
 */
export type NewsletterAboutResponse =
  | { status: 'ok'; about: NewsletterAbout }
  | { status: 'unavailable' };

export function newsletterAboutRoutes(opts: NewsletterAboutRoutesOptions = {}): FastifyPluginAsync {
  const cache = opts.cache ?? new AboutCache();

  return async (app) => {
    app.get('/newsletters/about', async (request): Promise<NewsletterAboutResponse> => {
      // Authed only — this makes an outbound request, so keep it behind a session.
      request.requireUser();
      const query = NewsletterAboutQuery.parse(request.query);

      const cached = cache.get(query.domain);
      if (cached) return { status: 'ok', about: cached };

      try {
        const about = await fetchNewsletterAbout({}, query);
        if (!about) return { status: 'unavailable' };
        cache.set(query.domain, about);
        return { status: 'ok', about };
      } catch (err) {
        request.log.warn({ err, domain: query.domain }, 'newsletter about lookup failed');
        return { status: 'unavailable' };
      }
    });
  };
}
