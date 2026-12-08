import type { FastifyInstance } from 'fastify';
import { createFixedWindowLimiter, type FixedWindowLimiter } from '../utils/fixed-window.js';
import type { Config } from '../config.js';

/**
 * Blanket per-IP burst limiting, applied ahead of every other hook.
 *
 * The targeted limiters (auth, inbound webhook, subscribe) defend specific abuse
 * paths. This defends everything else — roughly 120 routes that had no ceiling
 * of any kind. It runs on `onRequest`, which matters: the session lookup in
 * `plugins/auth.ts` is a `preHandler`, so without this a flood of requests
 * carrying any bearer token — valid or not — is a flood of Postgres queries.
 *
 * In-memory and per-instance, like every other limiter here (see
 * `utils/fixed-window.ts` for why there is no Redis on this path). Burst
 * control, not a durable quota: counters reset on deploy and do not span
 * replicas, so scaling the API past one instance multiplies the effective
 * ceiling by the replica count.
 *
 * Volumetric attacks are not this layer's job — those are absorbed at the edge,
 * upstream of Node. This bounds what reaches the process.
 */

/**
 * Routes that must never be limited, matched on the *registered route pattern*
 * rather than the request path — the pattern set comes from our own routing
 * table, so no amount of path trickery (`/health/../x`, `/healthz`) can smuggle
 * a request into it.
 *
 *  - `/health` + `/ready` are platform healthchecks. A 429 here reads to Railway
 *    as an unhealthy instance and would pull a *working* API from rotation —
 *    the limiter would cause the outage it exists to prevent.
 *  - The three mail webhooks authenticate a shared secret / HMAC first and each
 *    carry their own `INBOUND_RATE_PER_MINUTE` window (default 600), applied
 *    *after* that check so forged traffic can't lock out a legitimate provider
 *    burst. Letting the global ceiling clip them would undo that ordering.
 *
 *    This claim was false for two of the three until it was fixed: only
 *    `/api/email/inbound` built a limiter, so both Postmark routes — including
 *    the URL production is actually configured against — sat here exempt from
 *    the global ceiling with nothing of their own. If you add a route to this
 *    set, add its limiter in the same change.
 */
export const EXEMPT_ROUTES: ReadonlySet<string> = new Set([
  '/health',
  '/ready',
  '/webhooks/postmark/inbound',
  '/webhooks/postmark/events',
  '/api/email/inbound',
]);

/**
 * The tight ceiling. Membership is keyed on **cost per call** — a DB read, an
 * SVG render, an outbound fetch — for routes a human hits a handful of times,
 * not hundreds. Anything an attacker can call *without an account* belongs here
 * unless it fans out per page view (see ASSET_ROUTES); that direction is
 * enforced by `tests/route-auth-tiers.test.ts`.
 *
 * The converse does not hold, and deliberately so: a few authenticated routes
 * sit here too, because a session is not a spending limit. `/newsletters/about`
 * makes an outbound request per uncached call and `/stack/:token/subscribe`
 * writes rows — a logged-in abuser is still an abuser. That test names them
 * explicitly, so an *accidental* authed addition still shows up.
 */
export const PUBLIC_ROUTES: ReadonlySet<string> = new Set([
  // The browser posts these, so there is no session to key on and anyone can
  // forge them. The route carries its own tighter per-minute limiter too;
  // this tier is the outer bound.
  '/csp-report',
  // The publisher opt-out. Unauthenticated by design — the submitter is a
  // publisher who has just found a page about their business and has no
  // account. It writes a row per call, so it also carries its own tighter
  // per-IP window inside the route; this tier is the outer bound.
  '/publisher-requests',
  '/geo',
  '/newsletters/about',
  '/unsubscribe',
  // The three OAuth callbacks. Anyone can invoke them with a fabricated `code`,
  // and each one answers by exchanging that code with an upstream provider —
  // an outbound request per call, before we learn the caller was lying — then
  // writes a user row on success. The paired `/auth/google` and `/auth/apple`
  // *start* routes are deliberately not here: they mint a nonce, set a cookie
  // and redirect, touching neither the database nor the network.
  '/auth/google/callback',
  '/auth/apple/callback',
  '/auth/gmail/callback',
  '/s/:token',
  '/s/:token/images',
  '/shares/:token/og.svg',
  '/shares/:token/preview',
  '/stack/:token',
  '/stack/:token/subscribe',
  '/stack/:token/og.svg',
  '/stack/:token/preview',
]);

/**
 * Image routes, which legitimately fan out: opening one newsletter edition can
 * fire dozens of `/proxy/image` calls in a second, and a subscription list
 * renders a `/logo` per sender. They need a ceiling far above the public tier or
 * the reading view breaks — so the real defence for these is per-response (byte
 * caps, timeouts, the in-process logo cache), and this is only a backstop.
 */
export const ASSET_ROUTES: ReadonlySet<string> = new Set(['/proxy/image', '/logo']);

/** One entry per method the route answers, as `onRoute` saw it. */
export interface RegisteredRoute {
  method: string;
  url: string;
}

declare module 'fastify' {
  interface FastifyInstance {
    /**
     * Every route this instance registered. Populated as routes register, so it
     * is only complete from `onReady` onwards. Exists so a test can ask the
     * reverse of the boot check below — which registered routes no tier names —
     * without maintaining a second, driftable copy of the routing table.
     */
    rateLimitRouteInventory: RegisteredRoute[];
  }
}

export interface RateLimitOptions {
  config: Config;
  /**
   * Fail `ready()` if a tier names a route the instance never registered.
   * Opt-in because it is only meaningful on the full server — a partial
   * instance (a focused test, a one-off script) legitimately has almost none of
   * these routes. `buildServer` turns it on, which is where it matters.
   */
  assertRoutesExist?: boolean;
}

export function registerRateLimit(app: FastifyInstance, opts: RateLimitOptions): void {
  const { config } = opts;
  const global = createFixedWindowLimiter(config.RATE_LIMIT_GLOBAL_PER_MINUTE, 60);
  const publicTier = createFixedWindowLimiter(config.RATE_LIMIT_PUBLIC_PER_MINUTE, 60);
  const assetTier = createFixedWindowLimiter(config.RATE_LIMIT_ASSET_PER_MINUTE, 60);

  // Collected unconditionally: `tests/route-auth-tiers.test.ts` reads it to run
  // the check this one cannot — finding registered routes that *no* tier names.
  // Safe on a partial instance; it only ever describes what actually registered.
  const inventory: RegisteredRoute[] = [];
  const registered = new Set<string>();
  app.addHook('onRoute', (route) => {
    registered.add(route.url);
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    for (const method of methods) inventory.push({ method, url: route.url });
  });
  app.decorate('rateLimitRouteInventory', inventory);

  // Tiers match on exact route patterns, so renaming a route silently drops it
  // out of its tier — `/health` would stop being exempt and start 429ing the
  // platform healthcheck; a public route would quietly lose its tighter
  // ceiling. Neither failure is visible at the call site, so catch it at boot:
  // this plugin is registered before any route, so the onRoute hook sees them
  // all, and onReady runs once they're in.
  if (opts.assertRoutesExist) {
    app.addHook('onReady', async () => {
      const declared = [...EXEMPT_ROUTES, ...PUBLIC_ROUTES, ...ASSET_ROUTES];
      const missing = declared.filter((route) => !registered.has(route));
      if (missing.length > 0) {
        throw new Error(
          `rate-limit tiers name routes that are not registered: ${missing.join(', ')}. ` +
            'A route was renamed or removed — update the sets in plugins/rate-limit.ts.',
        );
      }
    });
  }

  app.addHook('onRequest', async (request, reply) => {
    const route = request.routeOptions?.url;
    // An unmatched path (404) has no pattern. It still gets the global ceiling —
    // scanning for routes that don't exist is exactly the traffic worth bounding.
    if (route !== undefined && EXEMPT_ROUTES.has(route)) return;

    const tier: FixedWindowLimiter | undefined =
      route === undefined
        ? undefined
        : ASSET_ROUTES.has(route)
          ? assetTier
          : PUBLIC_ROUTES.has(route)
            ? publicTier
            : undefined;

    // `request.ip` is only trustworthy because `server.ts` pins trustProxy to a
    // single hop. With trustProxy `true` it would be the caller's own
    // X-Forwarded-For value and this whole plugin would be decorative.
    const key = request.ip;

    if ((tier && !tier.allow(key)) || !global.allow(key)) {
      request.log.warn({ ip: key, route: route ?? request.url }, 'rate limit exceeded');
      return (
        reply
          .code(429)
          // Seconds, not a date: the window is fixed-width, so a full window is
          // the honest worst case for when the caller is next allowed through.
          .header('retry-after', '60')
          .send({ error: 'too_many_requests', statusCode: 429 })
      );
    }
  });
}
