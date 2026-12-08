/**
 * Complete a publisher's double opt-in on the reader's behalf.
 *
 * The effectful half of the confirmation loop; `confirmation-detector.ts` is the
 * pure half that decides whether we are allowed to act at all. Nothing here
 * re-decides that question — if the detector refuses, this returns without
 * touching the network.
 *
 * ## Why `net-guard`, not `url-guard`
 *
 * The link comes from a message we did not write, so it is a server-side fetch
 * of a sender-controlled URL — the same shape as the RFC 8058 unsubscribe POST
 * (`services/unsubscribe/rfc8058.js`) and the clip fetcher. `url-guard`'s
 * `isPublicHttpsUrl` is https-only and would reject the many real ESP
 * confirmation links that start on `http:` or redirect through it; it also
 * leaves the redirect walk to the caller. `net-guard.fetchPublicUrl`
 * re-validates the SSRF guard on *every* hop and additionally blocks
 * `localhost` / `*.local` / `*.internal` hostname shapes.
 */
import { NetGuardError, fetchPublicUrl, readCapped } from '../../utils/net-guard.js';
import {
  type ConfirmationMessage,
  type PendingSignup,
  type RefusalReason,
  detectConfirmation,
} from './confirmation-detector.js';
import { confirmPendingSignup } from './subscription-manager.js';
import type { SubscriptionManagerDeps } from './subscription-manager.js';

export const CONFIRMATION_FETCH_TIMEOUT_MS = 10_000;

/** A confirmation page is small. This is a cap, not an expectation. */
export const MAX_CONFIRMATION_BYTES = 512_000;

/**
 * Bot checks we must never try to satisfy. Detecting one is a *result* — the
 * publication is manual and the reader has to be told — not an error to retry.
 */
const CAPTCHA_MARKERS = /recaptcha|hcaptcha|cf-turnstile|g-recaptcha|are you a robot/i;

export type AutoConfirmOutcome =
  | { outcome: 'skipped'; reason: RefusalReason }
  | { outcome: 'confirmed'; host: string; matchedOn: string[]; status: number; promoted: boolean }
  | { outcome: 'captcha'; host: string }
  | { outcome: 'blocked'; host: string | null; detail: string }
  | { outcome: 'failed'; host: string; detail: string };

/** The injectable DNS resolver `net-guard` accepts, so tests can drive the guard. */
type NetGuardLookup = NonNullable<NonNullable<Parameters<typeof fetchPublicUrl>[1]>['lookup']>;

export interface AutoConfirmDeps extends Pick<SubscriptionManagerDeps, 'prisma'> {
  logger: { info: (obj: unknown, msg: string) => void; warn: (obj: unknown, msg: string) => void };
  fetchImpl?: typeof fetch;
  lookup?: NetGuardLookup;
  now?: () => Date;
}

export interface AutoConfirmInput {
  subscriptionId: string;
  message: ConfirmationMessage;
  pending: PendingSignup;
  suspect: boolean;
}

/**
 * Follow the link. GET only: a confirmation link is designed to be opened by a
 * mail client, and issuing anything else invites side effects we did not intend.
 */
async function followLink(deps: AutoConfirmDeps, url: string): Promise<AutoConfirmOutcome> {
  const host = new URL(url).hostname.toLowerCase();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CONFIRMATION_FETCH_TIMEOUT_MS);

  try {
    const res = await fetchPublicUrl(url, {
      ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
      ...(deps.lookup ? { lookup: deps.lookup } : {}),
      init: {
        method: 'GET',
        signal: controller.signal,
        headers: { 'User-Agent': 'NevarroConfirm/1.0 (+https://nevarroapp.com)' },
      },
    });

    const body = await readCapped(res, MAX_CONFIRMATION_BYTES);
    const text = body ? body.toString('utf8') : '';
    if (CAPTCHA_MARKERS.test(text)) return { outcome: 'captcha', host };

    if (!res.ok) {
      return { outcome: 'failed', host, detail: `upstream ${res.status}` };
    }
    return { outcome: 'confirmed', host, matchedOn: [], status: res.status, promoted: false };
  } catch (err) {
    if (err instanceof NetGuardError) {
      return { outcome: 'blocked', host, detail: err.message };
    }
    return {
      outcome: 'failed',
      host,
      detail: err instanceof Error ? err.message.slice(0, 200) : 'fetch failed',
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Detect, follow, promote — in that order, stopping at the first refusal.
 *
 * Every path logs exactly once, with the host and the reason. The alias and the
 * full URL are deliberately never logged: the alias is the reader's, and the URL
 * is single-use authority to change their subscription with the publisher. Same
 * discipline as `routes/admin/inbound.ts`.
 */
export async function attemptAutoConfirmation(
  deps: AutoConfirmDeps,
  input: AutoConfirmInput,
): Promise<AutoConfirmOutcome> {
  const now = (deps.now ?? (() => new Date()))();

  const verdict = detectConfirmation({
    message: input.message,
    pending: input.pending,
    suspect: input.suspect,
    now,
  });

  if (!verdict.confirmed) {
    return { outcome: 'skipped', reason: verdict.reason };
  }

  const followed = await followLink(deps, verdict.url);

  if (followed.outcome !== 'confirmed') {
    deps.logger.warn(
      {
        subscriptionId: input.subscriptionId,
        host: 'host' in followed ? followed.host : null,
        outcome: followed.outcome,
        matchedOn: verdict.matchedOn,
      },
      'auto-confirmation did not complete',
    );
    return followed;
  }

  const { promoted, from } = await confirmPendingSignup(
    { prisma: deps.prisma, ...(deps.now ? { now: deps.now } : {}) },
    input.subscriptionId,
  );

  deps.logger.info(
    {
      subscriptionId: input.subscriptionId,
      host: followed.host,
      status: followed.status,
      matchedOn: verdict.matchedOn,
      promotedFrom: from,
      promoted,
    },
    'auto-confirmed a publisher signup',
  );

  return { ...followed, matchedOn: verdict.matchedOn, promoted };
}
