import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { normalizeSignupAttribution } from '../src/services/signup-attribution.js';
import { redactLandingPath } from '../src/utils/redact.js';

/**
 * WHY THIS FILE EXISTS
 * ────────────────────
 * Two separate things, and they fail in opposite directions.
 *
 * The first is that attribution is recorded at all. It was not: the client has
 * sent `metadata` on every signup since the waitlist work, `SignupBody` had no
 * such key, and Zod strips unknown keys — so every signup's attribution was
 * discarded inside `parse()`, in silence, with no column anywhere to notice the
 * absence. The end-to-end test at the bottom is the oracle for that: a signup
 * arrives carrying a landing page, and the row exists afterwards.
 *
 * The second is that a share token must never land in the database. `/s/<token>`
 * IS permission to read an edition, and a visitor can land on one and then sign
 * up — so the landing path is a real route by which a live token reaches our
 * storage. The client redacts; this re-redacts, because a value that arrives over
 * HTTP is a claim and anyone can POST the register endpoint by hand.
 *
 * Both halves are asserted against the decision AND against the stored row. A
 * test that only checks the normalizer's return value cannot see a wiring bug,
 * which is the exact bug this work exists to fix.
 */

const LANDING = '/best/ai-newsletters';

describe('redactLandingPath', () => {
  it('redacts a capability token while keeping the shape', () => {
    expect(redactLandingPath('/s/AbC123_xyz-TOKEN')).toBe('/s/[redacted]');
    expect(redactLandingPath('/stack/sTok')).toBe('/stack/[redacted]');
    expect(redactLandingPath('/shares/tok99/og.svg')).toBe('/shares/[redacted]/og.svg');
  });

  it('drops the query string and the fragment wholesale', () => {
    expect(redactLandingPath('/newsletters?q=climate&utm_source=google')).toBe('/newsletters');
    expect(redactLandingPath('/newsletters#results')).toBe('/newsletters');
  });

  it('strips the query BEFORE redacting, so a token behind a ? cannot survive', () => {
    // Order matters here and the two orderings are not equivalent: the segment
    // regex stops at `?`, so redact-then-strip would leave `/s/tok` untouched
    // (it sits inside the query) and then throw away the `?` that was hiding it.
    const out = redactLandingPath('/login?next=/s/LIVE_TOKEN');
    expect(out).toBe('/login');
    expect(out).not.toContain('LIVE_TOKEN');
  });

  it('rejects anything that is not a path rather than coercing it', () => {
    // A full URL in a column named `landing_path` would read as a path to every
    // query written against it afterwards.
    expect(redactLandingPath('https://nevarroapp.com/s/tok')).toBeUndefined();
    expect(redactLandingPath('nevarroapp.com')).toBeUndefined();
    expect(redactLandingPath('')).toBeUndefined();
  });

  it('clamps a long path', () => {
    expect(redactLandingPath(`/${'a'.repeat(900)}`)).toHaveLength(512);
  });
});

describe('normalizeSignupAttribution', () => {
  it('returns null when nothing was captured, rather than a row of nulls', () => {
    // The distinction this protects: no row means nobody told us (old client,
    // mobile, OAuth). A row with a null referrer means we looked and there was
    // none — a direct visit. Merging them makes every "direct" figure count
    // signups that were never measured.
    expect(normalizeSignupAttribution({})).toBeNull();
    expect(normalizeSignupAttribution({ referrerHost: 'www.google.com' })).toBeNull();
    expect(normalizeSignupAttribution({ metadata: { utm_source: 'google' } })).toBeNull();
  });

  it('keeps a landing path with no referrer — that is a direct visit', () => {
    const out = normalizeSignupAttribution({ landingPath: LANDING });
    expect(out).toEqual({
      landingPath: LANDING,
      referrerHost: undefined,
      utmSource: undefined,
      utmMedium: undefined,
      utmCampaign: undefined,
      utmContent: undefined,
    });
  });

  it('lowercases a host and refuses anything that is not one', () => {
    expect(
      normalizeSignupAttribution({ landingPath: '/', referrerHost: 'WWW.Google.COM' }),
    ).toEqual(expect.objectContaining({ referrerHost: 'www.google.com' }));
    for (const bad of [
      'https://www.google.com/search?q=x', // a full URL, not a host
      'www.google.com/search', // a path
      'google.com:443', // a port
      'a@google.com',
      'google.com.',
      '.google.com',
      'a'.repeat(254),
    ]) {
      expect(
        normalizeSignupAttribution({ landingPath: '/', referrerHost: bad })?.referrerHost,
        `accepted ${bad} as a host`,
      ).toBeUndefined();
    }
  });

  it('maps the four UTM keys off metadata and ignores the rest', () => {
    const out = normalizeSignupAttribution({
      landingPath: LANDING,
      metadata: {
        utm_source: 'google',
        utm_medium: 'organic',
        utm_campaign: 'launch',
        utm_content: 'hero',
        // Not a UTM key. The client only stores the four, but `metadata` is a
        // free-form record on the wire, so this asserts the mapping is a
        // whitelist and not a passthrough.
        ref: 'somebody',
      },
    });
    expect(out).toEqual({
      landingPath: LANDING,
      referrerHost: undefined,
      utmSource: 'google',
      utmMedium: 'organic',
      utmCampaign: 'launch',
      utmContent: 'hero',
    });
  });

  it('redacts a capability token hidden in a UTM value', () => {
    const out = normalizeSignupAttribution({
      landingPath: LANDING,
      metadata: { utm_content: '/s/LIVE_TOKEN' },
    });
    expect(out?.utmContent).toBe('/s/[redacted]');
  });
});

describe('signup attribution, end to end', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({ prisma });
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  async function register(email: string, extra: Record<string, unknown>) {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email, password: 'strong-pw-1234', ...extra },
    });
    expect(res.statusCode).toBe(201);
    return prisma.signupAttribution.findFirst({ where: { user: { email } } });
  }

  it('records the landing page and referrer of a search visit', async () => {
    // THE ORACLE. A signup that arrived from a Google result for a collection
    // page, with its landing page recorded — the thing that was impossible
    // before this change, for every signup ever made.
    const row = await register('search-visitor@example.com', {
      landingPath: LANDING,
      referrerHost: 'www.google.com',
      metadata: { utm_source: 'google', utm_medium: 'organic' },
    });

    expect(row).not.toBeNull();
    expect(row!.landingPath).toBe(LANDING);
    expect(row!.referrerHost).toBe('www.google.com');
    expect(row!.utmSource).toBe('google');
    expect(row!.utmMedium).toBe('organic');
    expect(row!.createdAt).toBeInstanceOf(Date);
  });

  it('stores a share-link landing page redacted', async () => {
    const row = await register('share-visitor@example.com', {
      landingPath: '/s/LIVE_SHARE_TOKEN_abc123',
    });
    expect(row!.landingPath).toBe('/s/[redacted]');
    expect(row!.landingPath).not.toContain('LIVE_SHARE_TOKEN');
  });

  it('never lets a query string reach the database', async () => {
    const row = await register('query-visitor@example.com', {
      landingPath: '/newsletters?q=my+private+search&next=/s/TOKEN',
    });
    expect(row!.landingPath).toBe('/newsletters');
    expect(row!.landingPath).not.toContain('?');
    expect(row!.landingPath).not.toContain('private');
    expect(row!.landingPath).not.toContain('TOKEN');
  });

  it('writes no row when the client sent no attribution', async () => {
    expect(await register('silent-visitor@example.com', {})).toBeNull();
  });

  it('does not fail the signup when attribution is unusable', async () => {
    // A bad value must cost the user nothing. `register` already asserts 201.
    const row = await register('junk-visitor@example.com', {
      landingPath: 'https://evil.example/not-a-path',
      referrerHost: 'not a host at all',
    });
    expect(row).toBeNull();
    expect(
      await prisma.user.findUnique({ where: { email: 'junk-visitor@example.com' } }),
    ).not.toBeNull();
  });

  it('cascades away with the account', async () => {
    // Deletion is advertised as total and irreversible; an orphan attribution row
    // would keep a record of someone who asked to be forgotten.
    const email = 'departing@example.com';
    await register(email, { landingPath: LANDING });
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    await prisma.user.delete({ where: { id: user.id } });
    expect(await prisma.signupAttribution.findFirst({ where: { userId: user.id } })).toBeNull();
  });
});
