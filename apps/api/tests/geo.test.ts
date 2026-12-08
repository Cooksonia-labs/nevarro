import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { geoRoutes } from '../src/routes/geo.js';
import { resolveGeoLanguage } from '../src/services/geo-language.js';

describe('resolveGeoLanguage', () => {
  it('maps a known country to its dominant language', () => {
    expect(resolveGeoLanguage('JP')).toEqual({ country: 'JP', language: 'ja' });
    expect(resolveGeoLanguage('KR')).toEqual({ country: 'KR', language: 'ko' });
    expect(resolveGeoLanguage('MX')).toEqual({ country: 'MX', language: 'es' });
    expect(resolveGeoLanguage('BR')).toEqual({ country: 'BR', language: 'pt' });
  });

  it('is case-insensitive and trims', () => {
    expect(resolveGeoLanguage(' jp ')).toEqual({ country: 'JP', language: 'ja' });
  });

  it('returns nulls for unknown / anonymized / empty codes', () => {
    for (const code of ['XX', 'T1', '', undefined, null]) {
      expect(resolveGeoLanguage(code)).toEqual({ country: null, language: null });
    }
  });

  it('surfaces a known country whose language it has no mapping for', () => {
    // Antarctica: a real ISO code that isn't in the map.
    expect(resolveGeoLanguage('AQ')).toEqual({ country: 'AQ', language: null });
  });
});

describe('GET /geo', () => {
  async function inject(headers: Record<string, string>) {
    const app = Fastify();
    await app.register(geoRoutes);
    const res = await app.inject({ method: 'GET', url: '/geo', headers });
    await app.close();
    return res;
  }

  it('reads the Cloudflare country header', async () => {
    const res = await inject({ 'cf-ipcountry': 'KR' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ country: 'KR', language: 'ko' });
  });

  it('falls back to other CDN country headers', async () => {
    const res = await inject({ 'x-vercel-ip-country': 'JP' });
    expect(res.json()).toEqual({ country: 'JP', language: 'ja' });
  });

  it('returns nulls when no country header is present', async () => {
    const res = await inject({});
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ country: null, language: null });
  });
});
