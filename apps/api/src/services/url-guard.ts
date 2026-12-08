/**
 * SSRF guard for server-side fetches of client-supplied URLs (newsletter feed
 * discovery). The endpoint accepts a user-controlled domain/feed URL, so before
 * the server ever connects we require https and resolve the host to confirm it
 * isn't pointed at loopback, link-local (incl. cloud metadata 169.254.169.254),
 * or private/internal ranges. The DNS resolver is injectable so tests can drive
 * the guard deterministically without real network lookups.
 */

import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export type DnsLookup = (host: string) => Promise<Array<{ address: string; family: number }>>;

const defaultLookup: DnsLookup = (host) => lookup(host, { all: true });

/** True if an IPv4 dotted-quad is in a loopback/private/link-local/reserved range. */
function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true; // unparseable → treat as blocked
  }
  const [a, b] = parts as [number, number, number, number];
  if (a === 0) return true; // 0.0.0.0/8 (incl. 0.0.0.0)
  if (a === 10) return true; // 10.0.0.0/8 private
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local (cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240/4 reserved + 255.255.255.255
  return false;
}

/** True if an IPv6 address is loopback/unspecified/link-local/ULA/multicast. */
function isBlockedIpv6(ip: string): boolean {
  const addr = ip.toLowerCase();
  // IPv4-mapped (::ffff:a.b.c.d) — validate the embedded IPv4.
  const mapped = addr.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isBlockedIpv4(mapped[1] as string);
  if (addr === '::1' || addr === '::') return true; // loopback / unspecified
  if (
    addr.startsWith('fe8') ||
    addr.startsWith('fe9') ||
    addr.startsWith('fea') ||
    addr.startsWith('feb')
  )
    return true; // fe80::/10 link-local
  if (addr.startsWith('fc') || addr.startsWith('fd')) return true; // fc00::/7 unique-local
  if (addr.startsWith('ff')) return true; // ff00::/8 multicast
  return false;
}

export function isBlockedAddress(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return isBlockedIpv4(ip);
  if (kind === 6) return isBlockedIpv6(ip);
  return true; // not a valid IP → blocked
}

/**
 * Resolve `url` and decide whether it's safe to fetch: https scheme, a real
 * resolvable host, and every resolved address in a public range. Any error
 * (bad URL, DNS failure, no addresses) is treated as unsafe → false.
 */
export async function isPublicHttpsUrl(
  url: string,
  lookupImpl: DnsLookup = defaultLookup,
): Promise<boolean> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;

  const host = parsed.hostname;
  // Host given as an IP literal — check it directly, no DNS.
  if (isIP(host)) return !isBlockedAddress(host);
  // Bracketed IPv6 literal.
  if (host.startsWith('[') && host.endsWith(']')) {
    return !isBlockedAddress(host.slice(1, -1));
  }

  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookupImpl(host);
  } catch {
    return false;
  }
  if (addresses.length === 0) return false;
  return addresses.every((a) => !isBlockedAddress(a.address));
}
