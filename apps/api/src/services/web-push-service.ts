import type { PrismaClient } from '@prisma/client';
import { SignJWT, importJWK } from 'jose';
import type { Config } from '../config.js';

/**
 * Browser Web Push (RFC 8030 + VAPID, RFC 8292).
 *
 * Sends are **payload-less** "tickles": we authenticate to the push service
 * with a VAPID JWT (ES256, signed via `jose` — already a dep) and POST an empty
 * body. The service worker wakes on the `push` event (even with the tab closed),
 * fetches the newest issue from the API, and shows the OS notification. This
 * deliberately skips RFC 8291 payload encryption, so no `web-push` dependency.
 *
 * VAPID is optional config — with no keypair set, every function no-ops, so the
 * API boots and the rest of the app works unchanged.
 */

export interface WebPushDeps {
  prisma: PrismaClient;
  config: Config;
}

interface Vapid {
  publicKey: string;
  privateKey: string;
  subject: string;
}

/** Resolved VAPID config, or null when the keypair isn't set. */
export function getVapid(config: Config): Vapid | null {
  if (!config.VAPID_PUBLIC_KEY || !config.VAPID_PRIVATE_KEY) return null;
  return {
    publicKey: config.VAPID_PUBLIC_KEY,
    privateKey: config.VAPID_PRIVATE_KEY,
    subject: config.VAPID_SUBJECT,
  };
}

export function isWebPushConfigured(config: Config): boolean {
  return getVapid(config) !== null;
}

/**
 * Push endpoints are user-supplied, so the server must never POST to an
 * arbitrary URL (SSRF). Only the known push-service hosts are allowed — an
 * allowlist is stronger than IP filtering here (no DNS-rebinding window), since
 * legitimate endpoints only ever live on these providers.
 */
const ALLOWED_PUSH_HOSTS = [
  'fcm.googleapis.com', // Chrome / Edge / Chromium
  'push.services.mozilla.com', // Firefox (*.push.services.mozilla.com)
  'notify.windows.com', // Windows / Edge legacy (*.notify.windows.com)
  'push.apple.com', // Safari / Apple (web.push.apple.com)
];

export function isAllowedPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase();
  return ALLOWED_PUSH_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

/** The base64url uncompressed point split into the JWK x/y coordinates. */
function pointToXy(publicKeyB64u: string): { x: string; y: string } {
  const buf = Buffer.from(publicKeyB64u, 'base64url'); // 0x04 || x(32) || y(32)
  return {
    x: Buffer.from(buf.subarray(1, 33)).toString('base64url'),
    y: Buffer.from(buf.subarray(33, 65)).toString('base64url'),
  };
}

/** Build the `Authorization: vapid t=<jwt>, k=<pubkey>` header for one endpoint. */
async function vapidAuthorization(vapid: Vapid, endpoint: string): Promise<string> {
  const audience = new URL(endpoint).origin;
  const { x, y } = pointToXy(vapid.publicKey);
  const key = await importJWK({ kty: 'EC', crv: 'P-256', x, y, d: vapid.privateKey }, 'ES256');
  const jwt = await new SignJWT({})
    .setProtectedHeader({ typ: 'JWT', alg: 'ES256' })
    .setAudience(audience)
    .setSubject(vapid.subject)
    .setExpirationTime('12h')
    .sign(key);
  return `vapid t=${jwt}, k=${vapid.publicKey}`;
}

export interface WebPushSubscriptionInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** Prisma P2002 — a unique constraint rejected the insert. */
function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string } | null)?.code === 'P2002';
}

export async function saveSubscription(
  deps: WebPushDeps,
  userId: string,
  sub: WebPushSubscriptionInput,
): Promise<void> {
  // Endpoints are globally unique (one browser = one subscription). Callers
  // must validate the endpoint with isAllowedPushEndpoint first (SSRF guard).
  //
  // `userId` is in the `where`, not just the payload. Keying the update on the
  // endpoint alone meant anyone holding someone else's endpoint could POST it
  // and have the row reassigned to their own account — the victim silently
  // stops receiving new-edition pushes. The sibling `deleteSubscription` was
  // already scoped this way; this was the odd one out.
  //
  // The shared-browser case the old comment cared about (two people, one
  // browser) still resolves: the browser re-subscribes under a fresh endpoint
  // per push subscription, and a genuinely stale row is pruned on 404/410.
  // Claiming a live endpoint from another account is not a case worth
  // supporting at the cost of letting anyone do it.
  const claimed = await deps.prisma.webPushSubscription.updateMany({
    where: { endpoint: sub.endpoint, userId },
    data: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
  });
  if (claimed.count > 0) return;

  try {
    await deps.prisma.webPushSubscription.create({
      data: { userId, endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth },
    });
  } catch (err) {
    // Unique violation: the endpoint is already registered to a different
    // account. Silently no-op rather than transferring it or leaking whose it
    // is — the caller cannot tell this from a successful subscribe, which is
    // the point.
    if (!isUniqueViolation(err)) throw err;
  }
}

export async function deleteSubscription(
  deps: WebPushDeps,
  userId: string,
  endpoint: string,
): Promise<void> {
  // Scope by userId so a caller can only drop their own subscription (no IDOR).
  await deps.prisma.webPushSubscription.deleteMany({ where: { endpoint, userId } });
}

/** POST a payload-less push to one endpoint. `gone` => prune the subscription. */
async function pushToEndpoint(
  vapid: Vapid,
  endpoint: string,
  fetchImpl: typeof fetch,
): Promise<{ ok: boolean; gone: boolean }> {
  try {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        Authorization: await vapidAuthorization(vapid, endpoint),
        TTL: '86400',
        'Content-Length': '0',
        Urgency: 'normal',
      },
    });
    if (res.status === 404 || res.status === 410) return { ok: false, gone: true };
    return { ok: res.ok, gone: false };
  } catch {
    // Best-effort: a transient network error shouldn't prune the sub.
    return { ok: false, gone: false };
  }
}

/**
 * Push to every browser the user has registered, pruning dead endpoints.
 * Returns the number of successful sends. No-ops (returns 0) without VAPID.
 */
export async function sendToUser(
  deps: WebPushDeps,
  userId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<number> {
  const vapid = getVapid(deps.config);
  if (!vapid) return 0;

  const subs = await deps.prisma.webPushSubscription.findMany({
    where: { userId },
    select: { endpoint: true },
  });

  let sent = 0;
  for (const sub of subs) {
    // Defense in depth: never POST to a non-push-service host, even if a stale
    // row somehow slipped past the subscribe-time allowlist.
    if (!isAllowedPushEndpoint(sub.endpoint)) continue;
    const { ok, gone } = await pushToEndpoint(vapid, sub.endpoint, fetchImpl);
    if (gone)
      await deps.prisma.webPushSubscription.deleteMany({ where: { endpoint: sub.endpoint } });
    else if (ok) sent += 1;
  }
  return sent;
}

/**
 * Notify a user that a new edition arrived — gated on their opt-in preference
 * (`notifyOnNewIssues`). Wire this wherever a new NewsletterIssue is persisted
 * for a user. Best-effort; never throws (callers must not block on it).
 */
export async function notifyUserOfNewIssue(
  deps: WebPushDeps,
  userId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  try {
    const pref = await deps.prisma.userNotificationPreference.findUnique({
      where: { userId },
      select: { notifyOnNewIssues: true },
    });
    if (!pref?.notifyOnNewIssues) return;
    await sendToUser(deps, userId, fetchImpl);
  } catch {
    // never bubble up into the issue-creation path
  }
}
