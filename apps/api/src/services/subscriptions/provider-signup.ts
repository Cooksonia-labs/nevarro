/**
 * Bridge to the publisher-signup engine that already lives in the Python search
 * service (`services/search/app/signup.py`).
 *
 * That module knows how to actually subscribe an address on the two platforms
 * that expose a public, no-auth endpoint — Substack (`POST /api/v1/free`) and
 * Ghost (`send-magic-link`) — and returns an honest
 * `subscribed | no_handler | attempt_failed | signup_pending`. Reimplementing
 * that in Node would be a second source of truth for provider quirks, so we call
 * it instead.
 *
 * Why server-to-server rather than trusting the browser's result: the web app
 * already calls `POST {SEARCH_BASE}/subscribe` for catalog memory, but a verdict
 * that decides a subscription's state shouldn't be client-supplied. The Node API
 * *is* the session issuer, so it mints a short-lived token for the user and
 * presents it as the same cookie the Python service already verifies.
 *
 * Entirely best-effort. Unset `SEARCH_SERVICE_URL`, a down service, a timeout or
 * a garbled body all resolve to `'unavailable'`, which the provisioning policy
 * treats as "no provider signup available" — never as a failure of the subscribe.
 */

import type { Config } from '../../config.js';
import { signSession } from '../../utils/tokens.js';
import type { ProviderSignupOutcome } from './provisioning-policy.js';

const SIGNUP_TIMEOUT_MS = 8_000;
/** The bridge token only has to survive one in-flight request. */
const BRIDGE_TOKEN_TTL = '2m';

export interface ProviderSignupDeps {
  config: Config;
  fetchImpl?: typeof fetch;
}

export interface ProviderSignupInput {
  userId: string;
  /** Catalog id when known; the domain is a fine stand-in for web results. */
  newsletterId: string;
  name: string;
  domain: string;
  signupUrl?: string | null | undefined;
  /**
   * The per-subscription ingest alias to sign up with. Omitted when aliasing is
   * off or minting failed, in which case the Python service falls back to the
   * account's bare address — mail still arrives, it is just attributable to the
   * account rather than to this one subscription.
   */
  subscribeEmail?: string | undefined;
  /**
   * The paid plan the user picked, forwarded verbatim to the search service's
   * cost tracker. Nevarro never charges — it records what the publisher does.
   *
   * These were missing until 2026-08-21: the bridge sent neither, so every
   * subscribe through the Node path silently dropped the plan before it reached
   * the only store that keeps it. The browser used to cover for it by calling
   * `/subscribe` directly with the plan attached; routing Discover through here
   * removes that cover, so they have to travel.
   */
  costCents?: number | null | undefined;
  period?: string | null | undefined;
  /**
   * Whether to actually attempt a publisher signup, as opposed to just recording
   * the follow. False when the public feed is already delivering — there is no
   * reason to hand an address to a publisher we can already read, but the follow
   * still has to be recorded or Discover shows a real subscription as not
   * subscribed. Defaults true.
   */
  attemptSignup?: boolean | undefined;
}

export interface ProviderSignupResult {
  outcome: ProviderSignupOutcome;
  /** Where the user finishes signing up, when the provider told us. */
  signupUrl: string | null;
}

const UNAVAILABLE: ProviderSignupResult = { outcome: 'unavailable', signupUrl: null };

/**
 * Wire value → outcome. Anything unrecognised becomes `unavailable`, which the
 * policy reads as "no provider signup available" — the honest answer for a
 * response we could not interpret.
 *
 * `no_handler` and `attempt_failed` are newer than some deployed search
 * services, and an older one still answering `signup_pending` is handled by
 * that value continuing to exist rather than by a fallback: a rolling deploy
 * where api is ahead of search degrades to exactly today's behaviour instead of
 * to `unavailable`, which would wrongly report the service as unreachable.
 */
function normalizeOutcome(raw: unknown): ProviderSignupOutcome {
  switch (raw) {
    case 'subscribed':
      return 'subscribed';
    case 'signup_pending':
      return 'signup_pending';
    case 'no_handler':
      return 'no_handler';
    case 'attempt_failed':
      return 'attempt_failed';
    case 'failed':
      return 'failed';
    default:
      return 'unavailable';
  }
}

/**
 * Ask the search service to subscribe this user's hidden address with the
 * publisher. Resolves to `'unavailable'` for every failure mode.
 */
export async function attemptProviderSignup(
  deps: ProviderSignupDeps,
  input: ProviderSignupInput,
): Promise<ProviderSignupResult> {
  const baseUrl = deps.config.SEARCH_SERVICE_URL;
  if (!baseUrl) return UNAVAILABLE;

  const fetchImpl = deps.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SIGNUP_TIMEOUT_MS);

  try {
    const token = await signSession(input.userId, deps.config, BRIDGE_TOKEN_TTL);
    const res = await fetchImpl(new URL('/subscribe', baseUrl).toString(), {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'content-type': 'application/json',
        // The Python service authenticates with the same session cookie the
        // browser sends; presenting one here keeps that the only auth path.
        cookie: `flimsi_session=${token}`,
      },
      body: JSON.stringify({
        newsletter_id: input.newsletterId,
        name: input.name,
        domain: input.domain,
        ...(input.signupUrl ? { url: input.signupUrl } : {}),
        ...(input.subscribeEmail ? { subscribe_email: input.subscribeEmail } : {}),
        ...(input.costCents != null ? { price_cents: input.costCents } : {}),
        ...(input.period ? { period: input.period } : {}),
        ...(input.attemptSignup === false ? { attempt_signup: false } : {}),
      }),
    });

    if (!res.ok) return UNAVAILABLE;
    const body = (await res.json()) as { signupStatus?: unknown; signupUrl?: unknown };
    return {
      outcome: normalizeOutcome(body.signupStatus),
      signupUrl: typeof body.signupUrl === 'string' ? body.signupUrl : null,
    };
  } catch {
    return UNAVAILABLE;
  } finally {
    clearTimeout(timer);
  }
}
