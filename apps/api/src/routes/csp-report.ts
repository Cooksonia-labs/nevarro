import type { FastifyPluginAsync } from 'fastify';
import { createFixedWindowLimiter } from '../utils/fixed-window.js';
import { redactCapabilityTokens } from '../utils/redact.js';

/**
 * CSP violation collector.
 *
 * An unwatched `Report-Only` header collects exactly nothing — the violations
 * land in each visitor's console and nowhere else. This is the endpoint that
 * makes the policy observable, and therefore the thing that has to exist before
 * the policy is worth enforcing.
 *
 * It is an **unauthenticated write path that anyone on the internet can POST
 * to**, so it is treated like the inbound webhook: a hard body cap, a fixed
 * window limiter, no persistence, and a response that reveals nothing.
 */

/** Reports are small. Anything larger is not a browser. */
export const MAX_CSP_REPORT_BYTES = 16 * 1024;

/**
 * Ceiling per IP per minute. A real browser sends a handful per page load, and
 * a page that violates on every render is exactly the case worth seeing — so
 * this has to be generous enough not to hide a genuine storm, and tight enough
 * that one host cannot fill the logs. Violations are deduplicated by the
 * browser per document, which keeps honest traffic well under this.
 */
export const MAX_CSP_REPORTS_PER_MINUTE = 60;

/**
 * Strip capability tokens out of a URL before it reaches a log line.
 *
 * A share link is a capability: `/s/<token>` renders a full newsletter body to
 * anyone holding it. Logging the document URI verbatim would put live share
 * tokens in our own logs — which is the exact leak we are turning the
 * Cloudflare Web Analytics beacon off to stop. Adding it back on our own
 * infrastructure would be worse, not better, because we would own it.
 *
 * Re-exported from `utils/redact.ts`, which is now its home — signup attribution
 * stores a landing path that can be a share URL and needs the same rule, and a
 * service importing a route module to get at it would be backwards. Kept exported
 * here so `tests/csp-report.test.ts` still covers the behaviour this route
 * depends on.
 */
export { redactCapabilityTokens } from '../utils/redact.js';

/** Cap a logged string so one caller cannot write unbounded lines. */
function clamp(value: unknown, max = 512): string | undefined {
  if (typeof value !== 'string' || value.length === 0) return undefined;
  return redactCapabilityTokens(value).slice(0, max);
}

interface NormalizedReport {
  directive?: string | undefined;
  blockedUri?: string | undefined;
  documentUri?: string | undefined;
  disposition?: string | undefined;
  statusCode?: number | undefined;
}

/**
 * Two wire formats reach here and they are not the same shape:
 *
 *   `report-uri`  → `{ "csp-report": { "document-uri", "violated-directive", … } }`
 *                   one object, `application/csp-report`, no CORS preflight.
 *   `report-to`   → `[ { "type": "csp-violation", "body": { documentURL,
 *                   effectiveDirective, … } } ]` — an ARRAY, camelCase keys,
 *                   `application/reports+json`.
 *
 * Both are declared, because `report-to` is unsupported in Safari and older
 * Firefox — dropping `report-uri` would silently lose those visitors, and they
 * are a meaningful share of readers.
 */
export function normalizeReports(body: unknown): NormalizedReport[] {
  const out: NormalizedReport[] = [];

  // Reporting API: an array of envelopes.
  if (Array.isArray(body)) {
    for (const entry of body.slice(0, 20)) {
      if (!entry || typeof entry !== 'object') continue;
      const e = entry as Record<string, unknown>;
      if (e.type !== undefined && e.type !== 'csp-violation') continue;
      const b = (e.body ?? {}) as Record<string, unknown>;
      out.push({
        directive: clamp(b.effectiveDirective ?? b.violatedDirective, 64),
        blockedUri: clamp(b.blockedURL ?? b.blockedURI),
        documentUri: clamp(b.documentURL ?? e.url),
        disposition: clamp(b.disposition, 16),
        statusCode: typeof b.statusCode === 'number' ? b.statusCode : undefined,
      });
    }
    return out;
  }

  // report-uri: a single `{ "csp-report": {...} }`.
  if (body && typeof body === 'object') {
    const wrapper = body as Record<string, unknown>;
    const r = (wrapper['csp-report'] ?? wrapper) as Record<string, unknown>;
    if (r && typeof r === 'object') {
      out.push({
        directive: clamp(r['effective-directive'] ?? r['violated-directive'], 64),
        blockedUri: clamp(r['blocked-uri']),
        documentUri: clamp(r['document-uri']),
        disposition: clamp(r.disposition, 16),
        statusCode: typeof r['status-code'] === 'number' ? r['status-code'] : undefined,
      });
    }
  }
  return out;
}

export const cspReportRoutes: FastifyPluginAsync = async (app) => {
  const limiter = createFixedWindowLimiter(MAX_CSP_REPORTS_PER_MINUTE, 60);

  // Both report content types, registered INSIDE this plugin's encapsulation
  // context so they cannot hand a Buffer (or a differently-parsed body) to any
  // sibling route — the failure mode a previously-added raw parser caused.
  // They add NEW content types rather than overriding `application/json`.
  for (const contentType of ['application/csp-report', 'application/reports+json']) {
    app.addContentTypeParser(
      contentType,
      { parseAs: 'string', bodyLimit: MAX_CSP_REPORT_BYTES },
      (_req, body, done) => {
        try {
          done(null, JSON.parse(body as string));
        } catch {
          // A malformed report is not an error worth surfacing to the sender;
          // `null` flows through to the 204 below.
          done(null, null);
        }
      },
    );
  }

  app.post('/csp-report', async (request, reply) => {
    // Always 204, whatever happened. The browser does not read the body, and a
    // distinguishable response would let an anonymous caller probe the endpoint.
    if (!limiter.allow(request.ip)) return reply.status(204).send();

    for (const report of normalizeReports(request.body)) {
      if (!report.directive && !report.blockedUri) continue;
      request.log.warn(
        {
          directive: report.directive,
          blockedUri: report.blockedUri,
          documentUri: report.documentUri,
          disposition: report.disposition,
          statusCode: report.statusCode,
          ua: String(request.headers['user-agent'] ?? '').slice(0, 160),
        },
        'csp violation',
      );
    }

    return reply.status(204).send();
  });
};
