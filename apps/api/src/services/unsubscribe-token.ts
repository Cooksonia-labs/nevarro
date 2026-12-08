import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Self-contained, signed unsubscribe links. The token is
 * `base64url(payload).base64url(hmacSHA256(payload))`, so the unsubscribe
 * route can act on it without a logged-in session or a DB lookup — the
 * signature is the authorization.
 */
export interface UnsubscribePayload {
  /** Address to suppress. */
  email: string;
  /** Optional issuance time (ms epoch) for future expiry policies. */
  iat?: number;
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

export function signUnsubscribeToken(secret: string, payload: UnsubscribePayload): string {
  const data = base64url(JSON.stringify(payload));
  const sig = base64url(createHmac('sha256', secret).update(data).digest());
  return `${data}.${sig}`;
}

/**
 * Returns the payload when the signature is valid, otherwise `null`.
 * Never throws on malformed input — callers treat `null` as "reject".
 */
export function verifyUnsubscribeToken(secret: string, token: string): UnsubscribePayload | null {
  const dot = token.indexOf('.');
  if (dot <= 0 || dot === token.length - 1) return null;

  const data = token.slice(0, dot);
  const providedSig = token.slice(dot + 1);
  const expectedSig = base64url(createHmac('sha256', secret).update(data).digest());

  const providedBuf = Buffer.from(providedSig);
  const expectedBuf = Buffer.from(expectedSig);
  if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as unknown;
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'email' in parsed &&
      typeof (parsed as { email: unknown }).email === 'string'
    ) {
      return parsed as UnsubscribePayload;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * The RFC 8058 headers every piece of bulk mail must carry.
 *
 * Gmail and Yahoo have required one-click unsubscribe from bulk senders since
 * February 2024. A recipient who wants out and finds no working control reports
 * spam instead, and that costs domain reputation for months — so this is a
 * deliverability requirement, not a nicety.
 *
 * Both headers are needed and they are not interchangeable:
 *   - `List-Unsubscribe` is the URL (RFC 2369). On its own, clients render a
 *     link the user must visit.
 *   - `List-Unsubscribe-Post` is what makes it *one-click*: it tells the client
 *     it may POST `List-Unsubscribe=One-Click` itself, with no round trip
 *     through a browser. Omit it and the requirement is not met.
 *
 * Returns null when no secret is configured, so callers send mail without the
 * headers rather than with a link that 503s — a control that visibly fails is
 * worse than one that was never offered.
 */
export function unsubscribeHeaders(
  secret: string | undefined,
  apiBaseUrl: string | undefined,
  email: string,
): Record<string, string> | null {
  if (!secret || !apiBaseUrl) return null;
  const token = signUnsubscribeToken(secret, { email, iat: Date.now() });
  const url = new URL('/unsubscribe', apiBaseUrl);
  url.searchParams.set('token', token);
  return {
    'List-Unsubscribe': `<${url.toString()}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  };
}
