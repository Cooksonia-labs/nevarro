import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createFakeSigner, createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import {
  MAX_CSP_REPORTS_PER_MINUTE,
  normalizeReports,
  redactCapabilityTokens,
} from '../src/routes/csp-report.js';

/**
 * The CSP collector is an unauthenticated write path anyone on the internet can
 * POST to, and it exists to be written into a log. Two things therefore have to
 * hold, and neither is visible from reading the route:
 *
 *   1. Share tokens must never reach the log. `/s/<token>` is a capability that
 *      renders a full newsletter body to whoever holds it. The Cloudflare Web
 *      Analytics beacon was switched off precisely because it collected those
 *      paths; logging them ourselves would be worse, because we would own the
 *      log.
 *   2. It must stay cheap and quiet under abuse — bounded body, bounded rate,
 *      and a response that tells an anonymous caller nothing.
 */
describe('POST /csp-report', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({ prisma, signer: createFakeSigner() });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  describe('redactCapabilityTokens', () => {
    it('strips the token from every capability-bearing path shape', () => {
      expect(redactCapabilityTokens('https://nevarroapp.com/s/AbC123_xyz-TOKEN')).toBe(
        'https://nevarroapp.com/s/[redacted]',
      );
      expect(redactCapabilityTokens('https://api.nevarroapp.com/shares/tok99/og.svg')).toBe(
        'https://api.nevarroapp.com/shares/[redacted]/og.svg',
      );
      expect(redactCapabilityTokens('https://nevarroapp.com/stack/sTok/subscribe')).toBe(
        'https://nevarroapp.com/stack/[redacted]/subscribe',
      );
    });

    it('keeps the shape so the report is still diagnostic', () => {
      // The point is to know a violation happened on a share page, not which one.
      expect(redactCapabilityTokens('https://nevarroapp.com/s/tok?x=1')).toContain('/s/[redacted]');
      expect(redactCapabilityTokens('https://nevarroapp.com/s/tok?x=1')).toContain('?x=1');
    });

    it('leaves ordinary paths untouched', () => {
      const plain = 'https://nevarroapp.com/home?space=settings';
      expect(redactCapabilityTokens(plain)).toBe(plain);
      expect(redactCapabilityTokens('https://nevarroapp.com/settings')).toBe(
        'https://nevarroapp.com/settings',
      );
    });
  });

  describe('normalizeReports', () => {
    it('reads the legacy report-uri shape', () => {
      const [r] = normalizeReports({
        'csp-report': {
          'document-uri': 'https://nevarroapp.com/s/SECRET',
          'violated-directive': 'script-src',
          'blocked-uri': 'https://evil.example/x.js',
        },
      });
      expect(r!.directive).toBe('script-src');
      expect(r!.blockedUri).toBe('https://evil.example/x.js');
      // Redaction happens on the way in, not at the log call — so no later
      // refactor can accidentally route around it.
      expect(r!.documentUri).toBe('https://nevarroapp.com/s/[redacted]');
    });

    it('reads the Reporting API array shape', () => {
      const [r] = normalizeReports([
        {
          type: 'csp-violation',
          url: 'https://nevarroapp.com/home',
          body: {
            effectiveDirective: 'img-src',
            blockedURL: 'http://insecure.example/pic.png',
            documentURL: 'https://nevarroapp.com/s/SECRET',
            disposition: 'enforce',
          },
        },
      ]);
      expect(r!.directive).toBe('img-src');
      expect(r!.blockedUri).toBe('http://insecure.example/pic.png');
      expect(r!.documentUri).toBe('https://nevarroapp.com/s/[redacted]');
      expect(r!.disposition).toBe('enforce');
    });

    it('ignores non-CSP report types and malformed input', () => {
      expect(normalizeReports([{ type: 'deprecation', body: {} }])).toEqual([]);
      expect(normalizeReports(null)).toEqual([]);
      expect(normalizeReports('nonsense')).toEqual([]);
    });
  });

  describe('the endpoint', () => {
    it('accepts both content types and answers 204 either way', async () => {
      const legacy = await app.inject({
        method: 'POST',
        url: '/csp-report',
        headers: { 'content-type': 'application/csp-report' },
        payload: JSON.stringify({
          'csp-report': { 'violated-directive': 'script-src', 'blocked-uri': 'inline' },
        }),
      });
      expect(legacy.statusCode).toBe(204);

      const modern = await app.inject({
        method: 'POST',
        url: '/csp-report',
        headers: { 'content-type': 'application/reports+json' },
        payload: JSON.stringify([
          {
            type: 'csp-violation',
            body: { effectiveDirective: 'img-src', blockedURL: 'http://x/' },
          },
        ]),
      });
      expect(modern.statusCode).toBe(204);
    });

    it('answers 204 to garbage rather than 4xx', async () => {
      // A malformed report is not worth telling the sender about, and a
      // distinguishable response would let an anonymous caller probe the endpoint.
      const res = await app.inject({
        method: 'POST',
        url: '/csp-report',
        headers: { 'content-type': 'application/csp-report' },
        payload: 'not json at all',
      });
      expect(res.statusCode).toBe(204);
    });

    it('stays 204 once the per-IP ceiling is passed, and never 500s', async () => {
      const payload = JSON.stringify({
        'csp-report': { 'violated-directive': 'script-src', 'blocked-uri': 'inline' },
      });
      const codes = new Set<number>();
      for (let i = 0; i < MAX_CSP_REPORTS_PER_MINUTE + 10; i += 1) {
        const res = await app.inject({
          method: 'POST',
          url: '/csp-report',
          headers: { 'content-type': 'application/csp-report' },
          payload,
        });
        codes.add(res.statusCode);
      }
      // Rate limiting is silent on purpose: the browser does not read the body,
      // and a 429 would only teach a prober where the ceiling is.
      expect([...codes]).toEqual([204]);
    });
  });
});
