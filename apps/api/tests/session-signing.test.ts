import { generateKeyPairSync } from 'node:crypto';
import { decodeProtectedHeader, SignJWT, UnsecuredJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import { sessionKeyProblems } from '../src/config.js';
import {
  parseSigningKey,
  publicKeyPem,
  signSession,
  verifySession,
  type SessionKeyConfig,
} from '../src/utils/tokens.js';

/**
 * F-8. Sessions were HS256 under a secret the search service also held, so
 * that service could mint a session for anyone. With `JWT_SIGNING_KEY` the API
 * signs ES256 and a verifier needs only the public key.
 *
 * Every config here is a fresh object: the keyring is cached per config
 * identity, which is exactly how production holds one.
 */
const SECRET = 'a-session-secret-that-is-at-least-32-characters-long';

function p256(): string {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
}

const KEY = p256();
const cfg = (over: Partial<SessionKeyConfig> = {}): SessionKeyConfig => ({
  JWT_SECRET: SECRET,
  ...over,
});

describe('without a signing key nothing changes', () => {
  it('signs and verifies HS256 from a bare secret', async () => {
    const token = await signSession('u1', SECRET);
    expect(decodeProtectedHeader(token).alg).toBe('HS256');
    expect((await verifySession(token, SECRET)).userId).toBe('u1');
  });

  it('signs HS256 from a config with no key, verifiable by the bare secret', async () => {
    const token = await signSession('u1', cfg());
    expect(decodeProtectedHeader(token).alg).toBe('HS256');
    expect((await verifySession(token, SECRET)).userId).toBe('u1');
  });
});

describe('with a signing key', () => {
  it('signs ES256 and verifies it', async () => {
    const config = cfg({ JWT_SIGNING_KEY: KEY });
    const token = await signSession('u1', config, '1h', { kind: 'extension' });
    expect(decodeProtectedHeader(token).alg).toBe('ES256');
    expect(await verifySession(token, config)).toMatchObject({ userId: 'u1', kind: 'extension' });
  });

  it('is not verifiable with the shared secret — holding JWT_SECRET is no longer enough', async () => {
    const token = await signSession('u1', cfg({ JWT_SIGNING_KEY: KEY }));
    await expect(verifySession(token, SECRET)).rejects.toThrow();
  });

  it('still accepts existing HS256 sessions during the rollout', async () => {
    const old = await signSession('u1', SECRET);
    expect((await verifySession(old, cfg({ JWT_SIGNING_KEY: KEY }))).userId).toBe('u1');
  });

  it('refuses HS256 once it is retired', async () => {
    const old = await signSession('u1', SECRET);
    const config = cfg({ JWT_SIGNING_KEY: KEY, JWT_ACCEPT_HS256: false });
    await expect(verifySession(old, config)).rejects.toThrow(/not accepted/);
  });

  it('refuses ES256 signed by any other key', async () => {
    const forged = await signSession('victim', cfg({ JWT_SIGNING_KEY: p256() }));
    await expect(verifySession(forged, cfg({ JWT_SIGNING_KEY: KEY }))).rejects.toThrow();
  });

  it('refuses the algorithm-confusion forgery: HS256 keyed with the public key', async () => {
    // The classic attack on verifiers that take the key from the token's
    // `alg`: sign HMAC using the published public key as the secret.
    const forged = await new SignJWT({ userId: 'victim' })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode(publicKeyPem(KEY)));
    await expect(verifySession(forged, cfg({ JWT_SIGNING_KEY: KEY }))).rejects.toThrow();
  });

  it('refuses an unsigned token', async () => {
    const none = new UnsecuredJWT({ userId: 'victim' }).setIssuedAt().encode();
    await expect(verifySession(none, cfg({ JWT_SIGNING_KEY: KEY }))).rejects.toThrow();
    await expect(verifySession(none, SECRET)).rejects.toThrow();
  });
});

describe('parseSigningKey', () => {
  it('accepts a PEM flattened onto one line with \\n escapes', () => {
    const flat = KEY.trim().replace(/\n/g, '\\n');
    expect(parseSigningKey(flat).publicKey.asymmetricKeyType).toBe('ec');
  });

  it('refuses anything but P-256', () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 })
      .privateKey.export({ type: 'pkcs8', format: 'pem' })
      .toString();
    const p384 = generateKeyPairSync('ec', { namedCurve: 'secp384r1' })
      .privateKey.export({ type: 'pkcs8', format: 'pem' })
      .toString();
    expect(() => parseSigningKey(rsa)).toThrow(/P-256/);
    expect(() => parseSigningKey(p384)).toThrow(/P-256/);
    expect(() => parseSigningKey('not a key')).toThrow(/readable/);
  });

  it('derives the public key the search service is given', () => {
    expect(publicKeyPem(KEY)).toMatch(/^-----BEGIN PUBLIC KEY-----/);
    expect(publicKeyPem(KEY)).not.toContain('PRIVATE');
  });
});

describe('sessionKeyProblems', () => {
  it('passes the default and a valid key', () => {
    expect(sessionKeyProblems({ JWT_SIGNING_KEY: undefined, JWT_ACCEPT_HS256: true })).toEqual([]);
    expect(sessionKeyProblems({ JWT_SIGNING_KEY: KEY, JWT_ACCEPT_HS256: false })).toEqual([]);
  });

  it('refuses a key that will not parse, rather than failing every login later', () => {
    expect(sessionKeyProblems({ JWT_SIGNING_KEY: 'garbage', JWT_ACCEPT_HS256: true })).toHaveLength(
      1,
    );
  });

  it('refuses retiring HS256 with nothing to replace it', () => {
    expect(sessionKeyProblems({ JWT_SIGNING_KEY: undefined, JWT_ACCEPT_HS256: false })[0]).toMatch(
      /needs JWT_SIGNING_KEY/,
    );
  });
});
