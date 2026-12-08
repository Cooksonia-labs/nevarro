import { createPrivateKey, createPublicKey, type KeyObject } from 'node:crypto';
import { decodeProtectedHeader, jwtVerify, SignJWT } from 'jose';

/**
 * Session tokens: who signs them, and what a verifier is allowed to trust.
 *
 * ## Why there are two algorithms (SECURITY-REVIEW F-8)
 *
 * Sessions were HS256 under `JWT_SECRET`, and the search service verifies the
 * same cookie. HMAC verification needs the signing secret, so the search
 * service could also *mint* a session for any user — a compromise of that one
 * service was account takeover across the whole product.
 *
 * With `JWT_SIGNING_KEY` set (a P-256 private key), the API signs **ES256** and
 * the search service is given only the public half, which can verify and cannot
 * sign. HS256 is still *accepted* during the rollout so nobody is signed out,
 * and is switched off with `JWT_ACCEPT_HS256=false` once the search service has
 * dropped `JWT_SECRET` and the longest-lived HS256 token has expired.
 * `docs/SELF-HOSTING.md` has the three steps.
 *
 * Without `JWT_SIGNING_KEY` nothing changes: HS256 in, HS256 out, exactly as
 * before — which is what a fresh self-hosted install or the test suite gets.
 */

/**
 * What a token was minted for. Every token is checked against
 * `User.tokensValidAfter`; an `extension` token is also checked against
 * `User.extensionTokensValidAfter`, so the clipper can be disconnected on its
 * own (F-30b). A token without the claim predates it and is a `session`.
 */
export type TokenKind = 'session' | 'extension';

export interface SessionClaims {
  userId: string;
  /** Issued-at, seconds since epoch. Compared against `User.tokensValidAfter`. */
  issuedAt: number;
  kind: TokenKind;
}

export interface SignSessionOptions {
  kind?: TokenKind;
}

/**
 * The slice of `Config` session signing reads.
 *
 * Both optional keys are read defensively (`!== false`, `?.trim()`): the
 * hand-written `Config` literals in `tests/helpers/test-server.ts` are never
 * typechecked and carry neither, and must keep meaning "HS256 as before".
 */
export interface SessionKeyConfig {
  JWT_SECRET: string;
  JWT_SIGNING_KEY?: string | undefined;
  JWT_ACCEPT_HS256?: boolean | undefined;
}

/** A bare secret is the legacy shape: HS256 only. */
export type SessionKeySource = string | SessionKeyConfig;

interface Keyring {
  hmac: Uint8Array;
  es256: { privateKey: KeyObject; publicKey: KeyObject } | null;
  acceptHs256: boolean;
}

export class SessionKeyError extends Error {}

/**
 * Parse a P-256 private key in PKCS#8 or SEC1 PEM.
 *
 * Env files routinely flatten a PEM onto one line with literal `\n`, so those
 * are expanded first. Anything other than an EC P-256 key is refused rather
 * than signed with under a misleading `alg`.
 */
export function parseSigningKey(pem: string): { privateKey: KeyObject; publicKey: KeyObject } {
  const text = pem.includes('\\n') ? pem.replace(/\\n/g, '\n') : pem;
  let privateKey: KeyObject;
  try {
    privateKey = createPrivateKey(text.trim());
  } catch {
    throw new SessionKeyError('JWT_SIGNING_KEY is not a readable PEM private key');
  }
  if (
    privateKey.asymmetricKeyType !== 'ec' ||
    privateKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1'
  ) {
    throw new SessionKeyError('JWT_SIGNING_KEY must be an EC P-256 (prime256v1) private key');
  }
  return { privateKey, publicKey: createPublicKey(privateKey) };
}

/** The public half, as SPKI PEM — what the search service is given. */
export function publicKeyPem(signingKey: string): string {
  return parseSigningKey(signingKey).publicKey.export({ type: 'spki', format: 'pem' }).toString();
}

const byString = new Map<string, Keyring>();
const byConfig = new WeakMap<object, Keyring>();

function keyringFor(source: SessionKeySource): Keyring {
  if (typeof source === 'string') {
    let ring = byString.get(source);
    if (!ring) {
      ring = { hmac: new TextEncoder().encode(source), es256: null, acceptHs256: true };
      byString.set(source, ring);
    }
    return ring;
  }
  let ring = byConfig.get(source);
  if (!ring) {
    const pem = source.JWT_SIGNING_KEY?.trim();
    ring = {
      hmac: new TextEncoder().encode(source.JWT_SECRET),
      es256: pem ? parseSigningKey(pem) : null,
      // Load-bearing default: absent means accept, so an unconfigured install
      // and every untyped test config keep working.
      acceptHs256: source.JWT_ACCEPT_HS256 !== false,
    };
    byConfig.set(source, ring);
  }
  return ring;
}

export async function signSession(
  userId: string,
  keys: SessionKeySource,
  expiresIn: string = '7d',
  options: SignSessionOptions = {},
): Promise<string> {
  const ring = keyringFor(keys);
  // `session` is the default and is not written, so every existing token and
  // every existing caller keeps producing the same payload shape.
  const claims = options.kind === 'extension' ? { userId, kind: 'extension' } : { userId };
  const jwt = new SignJWT(claims).setIssuedAt().setExpirationTime(expiresIn);
  if (ring.es256) {
    return jwt.setProtectedHeader({ alg: 'ES256' }).sign(ring.es256.privateKey);
  }
  return jwt.setProtectedHeader({ alg: 'HS256' }).sign(ring.hmac);
}

export async function verifySession(token: string, keys: SessionKeySource): Promise<SessionClaims> {
  const ring = keyringFor(keys);

  // The key follows the header's `alg`, but only from an allowlist this
  // keyring decides — never the other way round. An ES256 header with no
  // public key, or an HS256 header once HS256 is retired, is refused before
  // any verification is attempted.
  const { alg } = decodeProtectedHeader(token);
  let key: KeyObject | Uint8Array;
  if (alg === 'ES256' && ring.es256) key = ring.es256.publicKey;
  else if (alg === 'HS256' && ring.acceptHs256) key = ring.hmac;
  else throw new Error(`session token algorithm not accepted: ${String(alg)}`);

  const { payload } = await jwtVerify(token, key, { algorithms: [alg] });
  if (typeof payload.userId !== 'string') {
    throw new Error('invalid session payload');
  }
  // `setIssuedAt()` always writes this, so a token without it is malformed
  // rather than merely old — reject instead of treating it as never-expiring.
  if (typeof payload.iat !== 'number') {
    throw new Error('invalid session payload: missing iat');
  }
  const kind: TokenKind = payload.kind === 'extension' ? 'extension' : 'session';
  return { userId: payload.userId, issuedAt: payload.iat, kind };
}
