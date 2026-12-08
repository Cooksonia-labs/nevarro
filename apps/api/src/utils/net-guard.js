import { lookup as dnsLookupCallback } from 'node:dns';
import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { Agent, buildConnector, fetch as undiciFetch } from 'undici';

/**
 * Outbound-request guard shared by everything that fetches a URL someone else
 * chose: the image proxy, RFC 8058 unsubscribe, web clips, confirmation links,
 * publisher signup, feed seeding, article hydration, logos.
 *
 * Three layers, and the third is the one that matters:
 *
 *  1. Hostname shape — `localhost`, `*.local`, `*.internal`, literal private IPs.
 *  2. A pre-flight DNS check (`assertPublicUrl`) — fast, gives a clear error,
 *     and lets tests inject a resolver.
 *  3. **The connection itself.** `guardedAgent` resolves the name inside the
 *     socket's own `lookup` and refuses a forbidden address there, so the
 *     address that is checked is the address that is connected to. A literal IP
 *     (which skips DNS) is checked in the connector before it dials.
 *
 * Layer 2 alone was not enough, and for a long time it was all there was
 * (SECURITY-REVIEW F-27): the pre-flight resolved the name, then `fetch`
 * resolved it again independently, so a short-TTL record answering "public"
 * then "127.0.0.1" passed the check and reached the private address. Layer 3
 * closes that: there is no second resolution to win.
 *
 * Because the agent guards every connection, it also guards every redirect hop
 * and every connection a pooled keep-alive reuses — not just the first URL.
 */

// ---------------------------------------------------------------------------
// Address classification
// ---------------------------------------------------------------------------

/** IPv4 ranges no outbound fetch may reach. [network, prefix length] */
const FORBIDDEN_V4 = [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8], // RFC 1918
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local (cloud metadata lives here)
  ['172.16.0.0', 12], // RFC 1918
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // TEST-NET-1
  ['192.88.99.0', 24], // 6to4 relay anycast
  ['192.168.0.0', 16], // RFC 1918
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // TEST-NET-2
  ['203.0.113.0', 24], // TEST-NET-3
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, includes 255.255.255.255
];

/** @param {string} ip dotted quad */
function v4ToInt(ip) {
  const parts = ip.split('.').map(Number);
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

/** @param {string} ip */
function isForbiddenV4(ip) {
  const value = v4ToInt(ip);
  return FORBIDDEN_V4.some(([network, prefix]) => {
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
    return (value & mask) === (v4ToInt(network) & mask);
  });
}

/**
 * Expand an IPv6 address into eight 16-bit groups. Handles `::` compression
 * and a trailing dotted-quad (`::ffff:1.2.3.4`).
 *
 * @param {string} ip
 * @returns {number[] | null}
 */
function expandV6(ip) {
  let address = ip.toLowerCase().split('%')[0];
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(address);
  if (dotted) {
    const v = v4ToInt(dotted[1]);
    address =
      address.slice(0, -dotted[1].length) +
      `${(v >>> 16).toString(16)}:${(v & 0xffff).toString(16)}`;
  }
  const halves = address.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 && missing !== 0) return null;
  if (missing < 0) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...tail];
  const out = groups.map((g) => parseInt(g, 16));
  return out.length === 8 && out.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffff)
    ? out
    : null;
}

/** @param {number} hi @param {number} lo */
function v4FromGroups(hi, lo) {
  return `${hi >>> 8}.${hi & 0xff}.${lo >>> 8}.${lo & 0xff}`;
}

/** @param {string} ip */
function isForbiddenV6(ip) {
  const g = expandV6(ip);
  if (!g) return true; // unparseable is not allowed through
  const allZeroUpTo = (n) => g.slice(0, n).every((x) => x === 0);

  if (allZeroUpTo(8)) return true; // ::
  if (allZeroUpTo(7) && g[7] === 1) return true; // ::1
  // IPv4-mapped ::ffff:a.b.c.d and IPv4-compatible ::a.b.c.d
  if (allZeroUpTo(5) && g[5] === 0xffff) return isForbiddenV4(v4FromGroups(g[6], g[7]));
  if (allZeroUpTo(6)) return isForbiddenV4(v4FromGroups(g[6], g[7]));
  // NAT64 64:ff9b::/96 — the low 32 bits are an IPv4 address
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) {
    return isForbiddenV4(v4FromGroups(g[6], g[7]));
  }
  // 6to4 2002::/16 — bits 16..48 are an IPv4 address
  if (g[0] === 0x2002) return isForbiddenV4(v4FromGroups(g[1], g[2]));
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local (deprecated)
  if ((g[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // documentation
  if (g[0] === 0x0100 && g.slice(1, 4).every((x) => x === 0)) return true; // discard-only
  return false;
}

/**
 * True when an IP literal is somewhere no outbound fetch may reach.
 *
 * @param {string} ip
 * @returns {boolean}
 */
export function isForbiddenAddress(ip) {
  const address = String(ip).replace(/^\[|\]$/g, '');
  const version = isIP(address.split('%')[0]);
  if (version === 4) return isForbiddenV4(address);
  if (version === 6) return isForbiddenV6(address);
  return false;
}

/**
 * Cheap synchronous check on the hostname itself (literal IPs and
 * internal-looking names). DNS-level validation happens at connect time.
 *
 * @param {string} hostname
 * @returns {boolean}
 */
export function isForbiddenHost(hostname) {
  const host = String(hostname)
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host.endsWith('.local') || host.endsWith('.internal')) return true;
  if (isIP(host.split('%')[0])) return isForbiddenAddress(host);
  return false;
}

export class NetGuardError extends Error {
  constructor(message = 'forbidden host') {
    super(message);
    this.name = 'NetGuardError';
    /** Lets socket-level callers recognise a guard refusal by code. */
    this.code = 'ENETGUARD';
  }
}

// ---------------------------------------------------------------------------
// Layer 2: pre-flight
// ---------------------------------------------------------------------------

/**
 * Validate that a URL is http(s) and points at a public host, including what
 * its name resolves to *right now*. Throws NetGuardError on violation.
 *
 * This is a pre-flight, not the guarantee: the name can answer differently a
 * moment later. The guarantee is `guardedAgent`, which re-checks at connect.
 *
 * @param {URL} url
 * @param {{ lookup?: typeof dnsLookup }} [opts]
 */
export async function assertPublicUrl(url, opts = {}) {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new NetGuardError('unsupported protocol');
  }
  if (isForbiddenHost(url.hostname)) {
    throw new NetGuardError('forbidden host');
  }
  if (!isIP(url.hostname.replace(/^\[|\]$/g, ''))) {
    const lookup = opts.lookup ?? dnsLookup;
    /** @type {{ address: string }[]} */
    let addresses;
    try {
      addresses = await lookup(url.hostname, { all: true });
    } catch {
      throw new NetGuardError('hostname did not resolve');
    }
    if (addresses.length === 0 || addresses.some((entry) => isForbiddenAddress(entry.address))) {
      throw new NetGuardError('forbidden host');
    }
  }
}

// ---------------------------------------------------------------------------
// Layer 3: the connection
// ---------------------------------------------------------------------------

/**
 * @typedef {(hostname: string, options: object, callback: (err: Error | null, addresses: { address: string; family: number }[]) => void) => void} CallbackResolver
 */

/**
 * Build a `dns.lookup`-compatible function that refuses forbidden addresses.
 * It is handed to the socket, so the answer it approves is the one used.
 * Any forbidden address in the answer refuses the whole name, matching the
 * pre-flight: a name that can answer "private" is not trusted to answer
 * "public" next time.
 *
 * @param {CallbackResolver} [resolve] injectable for tests; defaults to `dns.lookup`
 */
export function createGuardedLookup(resolve = /** @type {CallbackResolver} */ (dnsLookupCallback)) {
  /**
   * @param {string} hostname
   * @param {any} options
   * @param {Function} [callback]
   */
  return function guardedLookup(hostname, options, callback) {
    let opts = options;
    let cb = callback;
    if (typeof opts === 'function') {
      cb = opts;
      opts = {};
    }
    if (typeof opts === 'number') opts = { family: opts };
    const wantAll = Boolean(opts?.all);
    resolve(hostname, { ...opts, all: true }, (err, addresses) => {
      if (err) return cb(err);
      const list = Array.isArray(addresses) ? addresses : [];
      if (list.length === 0 || list.some((entry) => isForbiddenAddress(entry.address))) {
        return cb(new NetGuardError('forbidden host'));
      }
      if (wantAll) return cb(null, list);
      return cb(null, list[0].address, list[0].family);
    });
  };
}

/**
 * An undici dispatcher whose every connection is guarded.
 *
 * @param {{ resolve?: CallbackResolver; connectTimeout?: number }} [opts]
 */
export function createGuardedAgent(opts = {}) {
  const lookup = createGuardedLookup(opts.resolve);
  const connector = buildConnector({ lookup, timeout: opts.connectTimeout ?? 10_000 });
  return new Agent({
    connect(connectOpts, callback) {
      // A literal IP never reaches `lookup`, so it is checked here.
      if (isForbiddenHost(String(connectOpts.hostname))) {
        callback(new NetGuardError('forbidden host'), null);
        return;
      }
      connector(connectOpts, callback);
    },
  });
}

/** The process-wide guarded dispatcher. */
export const guardedAgent = createGuardedAgent();

/**
 * `fetch` whose connections can only reach public addresses. Follows whatever
 * redirect policy the caller asks for: every hop connects through the guard.
 * Typed as the platform `fetch` so it drops into any `fetchImpl` seam.
 *
 * @type {typeof fetch}
 */
export const guardedFetch = (input, init = {}) =>
  /** @type {Promise<Response>} */ (
    /** @type {unknown} */ (
      undiciFetch(
        /** @type {any} */ (input),
        /** @type {any} */ ({
          ...init,
          dispatcher: /** @type {any} */ (init).dispatcher ?? guardedAgent,
        }),
      )
    )
  );

/**
 * fetch() restricted to public hosts, re-validating every redirect hop.
 *
 * @param {string} rawUrl
 * @param {object} [opts]
 * @param {typeof fetch} [opts.fetchImpl] test seam; production uses `guardedFetch`
 * @param {typeof dnsLookup} [opts.lookup]
 * @param {number} [opts.maxRedirects]
 * @param {RequestInit} [opts.init]
 * @returns {Promise<Response>}
 */
export async function fetchPublicUrl(rawUrl, opts = {}) {
  const doFetch = opts.fetchImpl ?? guardedFetch;
  const maxRedirects = opts.maxRedirects ?? 3;
  const lookupOpts = opts.lookup ? { lookup: opts.lookup } : {};

  let current = new URL(rawUrl);
  for (let hop = 0; hop <= maxRedirects; hop++) {
    await assertPublicUrl(current, lookupOpts);
    const response = await doFetch(current.toString(), {
      ...opts.init,
      redirect: 'manual',
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) return response;
      current = new URL(location, current);
      continue;
    }
    return response;
  }
  throw new NetGuardError('too many redirects');
}

/**
 * Drain a response body into a Buffer, giving up as soon as it exceeds `max`.
 * Returns null when the cap is passed, having cancelled the stream so we stop
 * paying for bytes already decided against.
 *
 * Lives here beside `fetchPublicUrl` because it is the same concern: reading
 * from a host we do not control. `Content-Length` is that host's claim, not a
 * fact, and is absent entirely under chunked encoding — so checking size after
 * `arrayBuffer()` lets a host that lies allocate without bound first.
 *
 * @param {Response} upstream
 * @param {number} max
 * @returns {Promise<Buffer | null>}
 */
export async function readCapped(upstream, max) {
  const reader = upstream.body?.getReader();
  if (!reader) return Buffer.alloc(0);

  /** @type {Uint8Array[]} */
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}
