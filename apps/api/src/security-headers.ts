import type { FastifyInstance } from 'fastify';

/**
 * Baseline HTTP security headers applied to every API response.
 *
 * These are the safe, content-agnostic hardening headers — clickjacking and
 * MIME-sniffing protection, HSTS, a tight referrer + permissions policy. We do
 * NOT set a content `Content-Security-Policy` here: the API serves JSON, and the
 * few routes that return HTML (share preview / OG) set their own per-route CSP.
 * Headers are only set when a route hasn't already set them, so those per-route
 * values always win.
 */
const HEADERS: Record<string, string> = {
  // Force HTTPS for a year (incl. subdomains). Harmless over plain HTTP in dev.
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  // Don't let browsers MIME-sniff a response into a different content type.
  'X-Content-Type-Options': 'nosniff',
  // No one may frame an API response (defence-in-depth clickjacking).
  'X-Frame-Options': 'DENY',
  // Leak only the origin on cross-origin navigations, nothing on downgrade.
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  // Drop powerful features the API never needs.
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), browsing-topics=()',
  // Isolate the browsing context from cross-origin openers.
  'Cross-Origin-Opener-Policy': 'same-origin',
};

/** Register the baseline security-header hook on the given Fastify instance. */
export function registerSecurityHeaders(app: FastifyInstance): void {
  app.addHook('onRequest', async (_request, reply) => {
    for (const [name, value] of Object.entries(HEADERS)) {
      if (!reply.hasHeader(name)) reply.header(name, value);
    }
  });
}
