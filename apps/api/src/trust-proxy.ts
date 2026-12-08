/**
 * How many proxies sit between a client and this server.
 *
 * Railway terminates TLS at its edge and *appends* the peer address it
 * observed, so exactly one hop is ours to trust and the real client is the
 * LAST entry in `X-Forwarded-For`. The count is load-bearing: `true` means
 * "trust every hop", which walks the whole chain and hands back the *leftmost*
 * entry — a value the caller writes. That turns `request.ip` into
 * attacker-controlled input and every limiter keyed on it (auth login,
 * register, forgot-password, waitlist, inbound webhook) into a no-op: rotate
 * the header, get a fresh bucket.
 *
 * Raising this requires measuring the real hop count first — putting
 * Cloudflare's proxy in front of `api.` would add a second hop, which is why
 * that subdomain is deliberately DNS-only. See
 * `followups/cloudflare-proxy-api-trustproxy.md`.
 */
export const TRUSTED_PROXY_HOPS = 1;

/**
 * Trust exactly {@link TRUSTED_PROXY_HOPS} hops closest to this server.
 *
 * This is deliberately the **function** form and not the number
 * `TRUSTED_PROXY_HOPS`, which reads equivalent and is not.
 *
 * Fastify 5.12 replaced `proxy-addr` with `@fastify/forwarded` + `ipaddr.js`.
 * Under that resolver a *numeric* `trustProxy` is ignored outright:
 * `request.ip` becomes the socket peer for every request, byte-identical to
 * `trustProxy: false`. In production the socket peer is the Railway edge, so
 * every client on the internet would share ONE rate-limit bucket — the same
 * failure the hop count exists to prevent, arriving from the other direction
 * and with no error to notice.
 *
 * Measured directly, same three vectors on both versions
 * (peer `10.0.0.5`, so a bare header is a client that sent none of its own):
 *
 * | `X-Forwarded-For`        | 5.8.5 `1`     | 5.12.1 `1`  | 5.12.1 this fn |
 * | ------------------------ | ------------- | ----------- | -------------- |
 * | `7.7.7.7`                | `7.7.7.7`     | `10.0.0.5`  | `7.7.7.7`      |
 * | `8.8.8.8`                | `8.8.8.8`     | `10.0.0.5`  | `8.8.8.8`      |
 * | `9.9.9.1, 203.0.113.7`   | `203.0.113.7` | `10.0.0.5`  | `203.0.113.7`  |
 *
 * The third row is the spoof: a caller who forges `9.9.9.1` still gets keyed
 * on `203.0.113.7`, the address the edge actually saw.
 *
 * `apps/api/tests/rate-limits.test.ts` imports this exact function rather than
 * re-deriving the setting, so the suite cannot go green against a server it
 * does not mirror.
 */
export const trustOneProxyHop = (_address: string, hop: number): boolean =>
  hop < TRUSTED_PROXY_HOPS;
