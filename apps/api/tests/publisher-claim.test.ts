import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import {
  checkClaim,
  domainIsClaimedBy,
  revokeClaimsForDomain,
  startClaim,
} from '../src/services/publisher-claim/claim-service.js';
import {
  emailIsAtDomain,
  issueToken,
  normalizeDomain,
  TOKEN_PREFIX,
  verifyDnsToken,
  type TxtResolver,
} from '../src/services/publisher-claim/verify.js';

/**
 * WHY THIS FILE EXISTS
 * ────────────────────
 * An unverified claim flow is not a feature with a gap in it. It is a way to
 * hand one publisher's page to another, and the person it happens to finds out
 * when their listing starts saying something they did not write.
 *
 * The four tests the brief asks for are here by name. The ones around them exist
 * because "A cannot claim B's page" has to be true against every field an
 * attacker can set, not just against the obvious one.
 */

/** A resolver over a fixed zone. Never touches the network. */
function fakeResolver(zone: Record<string, string[][]>): TxtResolver {
  return async (hostname: string) => {
    const records = zone[hostname];
    if (!records) {
      const err = new Error('queryTxt ENOTFOUND') as NodeJS.ErrnoException;
      err.code = 'ENOTFOUND';
      throw err;
    }
    return records;
  };
}

/** Like `fakeResolver`, but reads a zone that the test mutates after startup. */
function fakeResolver2(getZone: () => Record<string, string[][]>): TxtResolver {
  return async (hostname: string) => {
    const records = getZone()[hostname];
    if (!records) {
      const err = new Error('queryTxt ENOTFOUND') as NodeJS.ErrnoException;
      err.code = 'ENOTFOUND';
      throw err;
    }
    return records;
  };
}

describe('domain normalisation refuses anything that is not a bare domain', () => {
  it('accepts a real domain and lowercases it', () => {
    expect(normalizeDomain('Stratechery.com')).toBe('stratechery.com');
    expect(normalizeDomain('  stratechery.com.  ')).toBe('stratechery.com');
    expect(normalizeDomain('news.sub.example.co.uk')).toBe('news.sub.example.co.uk');
  });

  it('refuses the shapes that read as one domain and resolve as another', () => {
    // Each of these is a real technique, not a hypothetical.
    for (const bad of [
      'https://stratechery.com', // a URL, not a domain
      'https://evil.com@stratechery.com/', // userinfo — resolves to evil.com
      'stratechery.com/../evil.com',
      'stratechery.com:8080',
      'localhost', // single label
      'com',
      '-stratechery.com',
      'stratechery-.com',
      'strat echery.com',
      '',
      'a'.repeat(254) + '.com',
    ]) {
      expect(normalizeDomain(bad), `accepted "${bad}"`).toBeNull();
    }
  });
});

describe('an email proves a domain only when it is AT that domain', () => {
  it('compares the part after the LAST @', () => {
    expect(emailIsAtDomain('ben@stratechery.com', 'stratechery.com')).toBe(true);
    expect(emailIsAtDomain('BEN@Stratechery.COM', 'stratechery.com')).toBe(true);
    // Reads like stratechery, delivers to evil.com. The whole reason this
    // function exists rather than a `startsWith`/`includes`.
    expect(emailIsAtDomain('stratechery.com@evil.com', 'stratechery.com')).toBe(false);
    expect(emailIsAtDomain('ben@evil.com', 'stratechery.com')).toBe(false);
    // A subdomain is not the domain. Rejected rather than generously accepted.
    expect(emailIsAtDomain('ben@mail.stratechery.com', 'stratechery.com')).toBe(false);
    expect(emailIsAtDomain('notanemail', 'stratechery.com')).toBe(false);
    expect(emailIsAtDomain('@stratechery.com', 'stratechery.com')).toBe(false);
  });
});

describe('DNS verification', () => {
  const token = 'TESTTOKEN_abc123';
  const record = `${TOKEN_PREFIX}${token}`;

  it('accepts the token on the challenge subdomain or the apex', async () => {
    const sub = fakeResolver({ [`_nevarro-challenge.example.com`]: [[record]] });
    expect((await verifyDnsToken('example.com', token, sub)).ok).toBe(true);

    const apex = fakeResolver({ 'example.com': [['v=spf1 -all'], [record]] });
    expect((await verifyDnsToken('example.com', token, apex)).ok).toBe(true);
  });

  it('joins a split TXT record before comparing', async () => {
    // The protocol chunks a long string at 255 bytes and it arrives as an array.
    const split = fakeResolver({ 'example.com': [[record.slice(0, 10), record.slice(10)]] });
    expect((await verifyDnsToken('example.com', token, split)).ok).toBe(true);
  });

  it('refuses a record that merely CONTAINS the token', async () => {
    // A TXT record is attacker-controlled on any domain an attacker owns. With
    // an `includes()` check they could pad our token into their own record —
    // so the comparison is whole-string.
    const padded = fakeResolver({ 'example.com': [[`prefix ${record} suffix`]] });
    expect((await verifyDnsToken('example.com', token, padded)).ok).toBe(false);
  });

  it('refuses a different token, and says why without leaking the token', async () => {
    const other = fakeResolver({ 'example.com': [[`${TOKEN_PREFIX}SOMEONE_ELSES_TOKEN`]] });
    const result = await verifyDnsToken('example.com', token, other);
    expect(result.ok).toBe(false);
    expect(result.reason).toBeTruthy();
    expect(result.reason).not.toContain(token);
  });

  it('treats a missing record as unproven rather than as an error', async () => {
    const empty = fakeResolver({});
    expect((await verifyDnsToken('example.com', token, empty)).ok).toBe(false);
  });
});

describe('issued tokens', () => {
  it('are unguessable and unique', () => {
    const tokens = new Set(Array.from({ length: 200 }, () => issueToken()));
    expect(tokens.size).toBe(200);
    for (const t of tokens) expect(t.length).toBeGreaterThanOrEqual(32);
  });
});

describe('the claim lifecycle', () => {
  let prisma: PrismaClient;
  const OWNER = 'ben@stratechery.com';
  const DOMAIN = 'stratechery.com';

  beforeAll(async () => {
    prisma = await setupTestDb();
  });
  afterAll(async () => {
    await teardownTestDb();
  });
  beforeEach(async () => {
    await prisma.publisherClaimEvent.deleteMany();
    await prisma.publisherDomainClaim.deleteMany();
  });

  /** THE BRIEF'S TEST 1. */
  it('lets a verified owner claim their domain', async () => {
    const started = await startClaim(
      { prisma },
      { domain: DOMAIN, email: OWNER, method: 'DNS_TXT' },
    );
    expect(started).not.toBeNull();

    const zone = fakeResolver({
      [`_nevarro-challenge.${DOMAIN}`]: [[`${TOKEN_PREFIX}${started!.token}`]],
    });
    expect(await checkClaim({ prisma, resolveTxt: zone }, started!.token)).toBe('VERIFIED');
    expect(await domainIsClaimedBy({ prisma }, DOMAIN, OWNER)).toBe(true);
  });

  /** THE BRIEF'S TEST 2. */
  it('refuses an unverified request whatever it asserts', async () => {
    const started = await startClaim(
      { prisma },
      { domain: DOMAIN, email: OWNER, method: 'DNS_TXT' },
    );

    // No record published. Asserting ownership is not evidence of it.
    const empty = fakeResolver({});
    expect(await checkClaim({ prisma, resolveTxt: empty }, started!.token)).toBe('FAILED');
    expect(await domainIsClaimedBy({ prisma }, DOMAIN, OWNER)).toBe(false);

    // A record with somebody else's token is equally worthless.
    const wrong = fakeResolver({ [`${DOMAIN}`]: [[`${TOKEN_PREFIX}${issueToken()}`]] });
    expect(await checkClaim({ prisma, resolveTxt: wrong }, started!.token)).toBe('FAILED');
    expect(await domainIsClaimedBy({ prisma }, DOMAIN, OWNER)).toBe(false);
  });

  /** THE BRIEF'S TEST 3 — attempted through every field that exists. */
  it('does not let one party claim another publication by any path', async () => {
    const ATTACKER = 'me@evil.com';

    // The attacker proves evil.com honestly — they really do control it.
    const started = await startClaim(
      { prisma },
      { domain: 'evil.com', email: ATTACKER, method: 'DNS_TXT' },
    );
    const zone = fakeResolver({
      [`_nevarro-challenge.evil.com`]: [[`${TOKEN_PREFIX}${started!.token}`]],
    });
    expect(await checkClaim({ prisma, resolveTxt: zone }, started!.token)).toBe('VERIFIED');

    // …and that buys authority over evil.com and nothing else. There is no
    // `publication` field to point at somebody else's page, which is why this
    // holds structurally rather than because a check remembered to run.
    expect(await domainIsClaimedBy({ prisma }, 'evil.com', ATTACKER)).toBe(true);
    expect(await domainIsClaimedBy({ prisma }, DOMAIN, ATTACKER)).toBe(false);

    // Nor by publishing the token on their own domain while naming another.
    const crossed = await startClaim(
      { prisma },
      { domain: DOMAIN, email: ATTACKER, method: 'DNS_TXT' },
    );
    const attackerZone = fakeResolver({
      [`_nevarro-challenge.evil.com`]: [[`${TOKEN_PREFIX}${crossed!.token}`]],
      'evil.com': [[`${TOKEN_PREFIX}${crossed!.token}`]],
    });
    expect(await checkClaim({ prisma, resolveTxt: attackerZone }, crossed!.token)).toBe('FAILED');
    expect(await domainIsClaimedBy({ prisma }, DOMAIN, ATTACKER)).toBe(false);

    // Nor via an email at a domain they control while naming another.
    expect(
      await startClaim({ prisma }, { domain: DOMAIN, email: ATTACKER, method: 'EMAIL' }),
      'an address at evil.com must not start an EMAIL claim on stratechery.com',
    ).toBeNull();
  });

  /** THE BRIEF'S TEST 4. */
  it('stops granting access the moment a claim is revoked', async () => {
    const started = await startClaim(
      { prisma },
      { domain: DOMAIN, email: OWNER, method: 'DNS_TXT' },
    );
    const zone = fakeResolver({
      [`_nevarro-challenge.${DOMAIN}`]: [[`${TOKEN_PREFIX}${started!.token}`]],
    });
    await checkClaim({ prisma, resolveTxt: zone }, started!.token);
    expect(await domainIsClaimedBy({ prisma }, DOMAIN, OWNER)).toBe(true);

    expect(
      await revokeClaimsForDomain({ prisma }, DOMAIN, 'admin@nevarroapp.com', 'ownership disputed'),
    ).toBe(1);

    // Immediately — the authorization question is asked of the database, not of
    // a cached session, so there is no window where the old answer is still good.
    expect(await domainIsClaimedBy({ prisma }, DOMAIN, OWNER)).toBe(false);

    // And the old token cannot re-verify its way back in.
    expect(await checkClaim({ prisma, resolveTxt: zone }, started!.token)).toBe('REVOKED');
    expect(await domainIsClaimedBy({ prisma }, DOMAIN, OWNER)).toBe(false);
  });

  it('expires a pending claim rather than leaving a token alive forever', async () => {
    const started = await startClaim(
      { prisma },
      { domain: DOMAIN, email: OWNER, method: 'DNS_TXT' },
    );
    const zone = fakeResolver({
      [`_nevarro-challenge.${DOMAIN}`]: [[`${TOKEN_PREFIX}${started!.token}`]],
    });
    const later = new Date(started!.expiresAt.getTime() + 1000);
    expect(await checkClaim({ prisma, resolveTxt: zone }, started!.token, later)).toBe('EXPIRED');
    expect(await domainIsClaimedBy({ prisma }, DOMAIN, OWNER)).toBe(false);
  });

  it('does not verify on an unknown token', async () => {
    expect(await checkClaim({ prisma }, 'not-a-real-token-000000000000')).toBe('NOT_FOUND');
  });

  it('logs who did what, without ever writing the token down', async () => {
    const started = await startClaim(
      { prisma },
      { domain: DOMAIN, email: OWNER, method: 'DNS_TXT' },
    );
    const zone = fakeResolver({
      [`_nevarro-challenge.${DOMAIN}`]: [[`${TOKEN_PREFIX}${started!.token}`]],
    });
    await checkClaim({ prisma, resolveTxt: zone }, started!.token);
    await revokeClaimsForDomain({ prisma }, DOMAIN, 'admin@nevarroapp.com', 'ownership disputed');

    const events = await prisma.publisherClaimEvent.findMany({ orderBy: { createdAt: 'asc' } });
    expect(events.map((e) => e.action)).toEqual(['ISSUED', 'VERIFIED', 'REVOKED']);
    expect(events.map((e) => e.actor)).toEqual([OWNER, OWNER, 'admin@nevarroapp.com']);
    // The log is read by admins and pasted into support threads. The token is
    // the thing that proves control, so it must not be in there.
    expect(JSON.stringify(events)).not.toContain(started!.token);
  });

  it('refuses to start a claim on something that is not a domain', async () => {
    for (const bad of ['https://evil.com@stratechery.com/', 'localhost', 'not a domain']) {
      expect(
        await startClaim({ prisma }, { domain: bad, email: OWNER, method: 'DNS_TXT' }),
        `started a claim on "${bad}"`,
      ).toBeNull();
    }
    expect(await prisma.publisherDomainClaim.count()).toBe(0);
  });
});

describe('the claim endpoints', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;
  const OWNER = 'ben@stratechery.com';
  const DOMAIN = 'stratechery.com';
  /** Filled by each test so the resolver can answer for the token just issued. */
  let zone: Record<string, string[][]> = {};

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({
      prisma,
      publisherClaim: { resolveTxt: fakeResolver2(() => zone) },
    });
  });
  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });
  beforeEach(async () => {
    zone = {};
    await prisma.publisherClaimEvent.deleteMany();
    await prisma.publisherDomainClaim.deleteMany();
  });

  const start = (payload: Record<string, unknown>) =>
    app.inject({ method: 'POST', url: '/publisher-claims', payload });
  const check = (token: string) =>
    app.inject({ method: 'POST', url: '/publisher-claims/check', payload: { token } });

  it('issues a token and tells the publisher exactly what record to add', async () => {
    const res = await start({ domain: DOMAIN, email: OWNER, method: 'DNS_TXT' });
    expect(res.statusCode).toBe(202);
    const body = res.json() as Record<string, any>;
    expect(body.domain).toBe(DOMAIN);
    expect(body.instructions.recordName).toBe(`_nevarro-challenge.${DOMAIN}`);
    expect(body.instructions.recordValue).toMatch(/^nevarro-site-verification=/);
  });

  it('verifies over HTTP once the record exists, and not before', async () => {
    const started = (
      await start({ domain: DOMAIN, email: OWNER, method: 'DNS_TXT' })
    ).json() as any;
    const token = started.instructions.recordValue.split('=')[1];

    // Nothing published yet.
    expect((await check(token)).statusCode).toBe(409);

    zone = { [`_nevarro-challenge.${DOMAIN}`]: [[started.instructions.recordValue]] };
    expect((await check(token)).statusCode).toBe(200);
    expect(await domainIsClaimedBy({ prisma }, DOMAIN, OWNER)).toBe(true);
  });

  it('takes no publication field, so a page cannot be named at all', async () => {
    // The security property, asserted at the HTTP boundary. Zod strips unknown
    // keys, so a `publication` in the body reaches nothing — but the claim it
    // creates must still be over the DOMAIN the caller proved, never a page.
    const res = await start({
      domain: 'evil.com',
      email: 'me@evil.com',
      method: 'DNS_TXT',
      publication: 'stratechery',
      slug: 'stratechery',
    });
    expect(res.statusCode).toBe(202);
    const row = await prisma.publisherDomainClaim.findFirstOrThrow();
    expect(row.domain).toBe('evil.com');
    expect(JSON.stringify(row)).not.toContain('stratechery');
  });

  it('answers the same for an unknown token as for a revoked one', async () => {
    // Distinguishing them tells an attacker which tokens are real, and which
    // domains were claimed and then taken away — the ones worth attacking next.
    const started = (
      await start({ domain: DOMAIN, email: OWNER, method: 'DNS_TXT' })
    ).json() as any;
    const token = started.instructions.recordValue.split('=')[1];
    zone = { [`_nevarro-challenge.${DOMAIN}`]: [[started.instructions.recordValue]] };
    await check(token);
    await revokeClaimsForDomain({ prisma }, DOMAIN, 'admin@nevarroapp.com', 'disputed');

    const revoked = await check(token);
    const unknown = await check('a-token-that-was-never-issued-000');
    expect(revoked.statusCode).toBe(unknown.statusCode);
    expect(revoked.body).toBe(unknown.body);
  });

  it('refuses an EMAIL claim from an address at another domain', async () => {
    const res = await start({ domain: DOMAIN, email: 'me@evil.com', method: 'EMAIL' });
    // Same 202 shape — the endpoint does not confirm what it rejected — but
    // nothing is written and no token is handed out.
    expect(res.statusCode).toBe(202);
    expect((res.json() as any).instructions).toBeUndefined();
    expect(await prisma.publisherDomainClaim.count()).toBe(0);
  });

  it('rate limits per IP, because this endpoint makes outbound DNS queries', async () => {
    const limited = await app.inject({
      method: 'POST',
      url: '/publisher-claims',
      payload: { domain: DOMAIN, email: OWNER, method: 'DNS_TXT' },
      headers: { 'x-forwarded-for': '203.0.113.9' },
    });
    // The limiter is shared across both routes; exhaust it and confirm a 429
    // rather than an unbounded free DNS-lookup amplifier.
    expect([202, 429]).toContain(limited.statusCode);
    let saw429 = false;
    for (let i = 0; i < 30; i++) {
      const r = await check('probe-token-not-real-00000000');
      if (r.statusCode === 429) {
        saw429 = true;
        break;
      }
    }
    expect(saw429, 'the claim endpoints are not rate limited').toBe(true);
  });
});
