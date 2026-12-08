import { readFileSync } from 'node:fs';
import { createRemoteJWKSet, importPKCS8, jwtVerify, SignJWT } from 'jose';

const APPLE_AUTH_ENDPOINT = 'https://appleid.apple.com/auth/authorize';
const APPLE_TOKEN_ENDPOINT = 'https://appleid.apple.com/auth/token';
const APPLE_JWKS_URL = new URL('https://appleid.apple.com/auth/keys');
const APPLE_ISSUER = 'https://appleid.apple.com';
const APPLE_SCOPE = 'name email';
// Apple caps the client-secret JWT lifetime at 6 months.
const CLIENT_SECRET_TTL_SECONDS = 60 * 60 * 24 * 180;

// jose fetches and caches/rotates Apple's signing keys across calls.
const appleJwks = createRemoteJWKSet(APPLE_JWKS_URL);

export class AppleOAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AppleOAuthError';
  }
}

export interface AppleProfile {
  /** Apple's stable account identifier (the `sub` claim). */
  sub: string;
  email: string;
  emailVerified: boolean;
}

/** The name Apple returns ONLY on the user's first authorization. */
export interface AppleUserName {
  firstName?: string;
  lastName?: string;
}

function loadPrivateKeyPem(inline: string | undefined, path: string | undefined): string {
  if (inline) {
    // Allow the PEM to be stored in an env var with literal "\n" newlines.
    return inline.includes('\\n') ? inline.replace(/\\n/g, '\n') : inline;
  }
  if (path) {
    return readFileSync(path, 'utf8');
  }
  throw new AppleOAuthError('Apple private key not configured');
}

/**
 * Apple's "client secret" is an ES256 JWT signed with the .p8 key (valid up to
 * 6 months). Generated per request rather than stored as a static secret.
 */
export async function generateAppleClientSecret(params: {
  teamId: string;
  keyId: string;
  servicesId: string;
  privateKeyInline: string | undefined;
  privateKeyPath: string | undefined;
}): Promise<string> {
  const pem = loadPrivateKeyPem(params.privateKeyInline, params.privateKeyPath);
  let key;
  try {
    key = await importPKCS8(pem, 'ES256');
  } catch {
    throw new AppleOAuthError('Invalid Apple private key (.p8)');
  }
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: params.keyId })
    .setIssuer(params.teamId)
    .setIssuedAt(now)
    .setExpirationTime(now + CLIENT_SECRET_TTL_SECONDS)
    .setAudience(APPLE_ISSUER)
    .setSubject(params.servicesId)
    .sign(key);
}

/** Build the Apple consent URL the browser is redirected to. */
export function buildAppleAuthUrl(params: {
  servicesId: string;
  redirectUri: string;
  state: string;
}): string {
  const url = new URL(APPLE_AUTH_ENDPOINT);
  url.searchParams.set('client_id', params.servicesId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', APPLE_SCOPE);
  // form_post is required to receive name/email — Apple POSTs the callback.
  url.searchParams.set('response_mode', 'form_post');
  url.searchParams.set('state', params.state);
  return url.toString();
}

interface AppleTokenResponse {
  id_token?: string;
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  token_type?: string;
}

/** Exchange the authorization `code` for Apple tokens (server-to-server). */
export async function exchangeAppleCode(params: {
  code: string;
  clientSecret: string;
  servicesId: string;
  redirectUri: string;
}): Promise<AppleTokenResponse> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: params.code,
    client_id: params.servicesId,
    client_secret: params.clientSecret,
    redirect_uri: params.redirectUri,
  });
  const res = await fetch(APPLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!res.ok) {
    throw new AppleOAuthError(`Apple token exchange failed (${res.status})`);
  }
  return (await res.json()) as AppleTokenResponse;
}

/**
 * Cryptographically verify an Apple ID token against Apple's JWKS, checking
 * issuer + audience. Never trust an unverified/decoded ID token for identity.
 */
export async function verifyAppleIdToken(
  idToken: string,
  servicesId: string,
): Promise<AppleProfile> {
  let payload;
  try {
    ({ payload } = await jwtVerify(idToken, appleJwks, {
      issuer: APPLE_ISSUER,
      audience: servicesId,
    }));
  } catch {
    throw new AppleOAuthError('Invalid Apple ID token');
  }

  const sub = typeof payload.sub === 'string' ? payload.sub : '';
  if (!sub) {
    throw new AppleOAuthError('Apple ID token missing sub');
  }
  const email = typeof payload.email === 'string' ? payload.email : '';
  const emailVerified = payload.email_verified === true || payload.email_verified === 'true';

  return { sub, email, emailVerified };
}

/** Parse the `user` form field Apple sends only on the first authorization. */
export function parseAppleUserName(userField: string | undefined): AppleUserName | undefined {
  if (!userField) return undefined;
  try {
    const parsed = JSON.parse(userField) as {
      name?: { firstName?: string; lastName?: string };
    };
    const name = parsed.name;
    if (!name) return undefined;
    const result: AppleUserName = {};
    if (typeof name.firstName === 'string') result.firstName = name.firstName;
    if (typeof name.lastName === 'string') result.lastName = name.lastName;
    return result.firstName || result.lastName ? result : undefined;
  } catch {
    return undefined;
  }
}
