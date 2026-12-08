import { publications } from '@nevarro/catalog';

/**
 * The icon a publication declares on its own page — the last-resort logo source.
 *
 * ## Why this exists at request time
 *
 * `GET /logo` asks Google and DuckDuckGo, both of which are *caches of a site's
 * favicon*. For a real share of publishers all they hold is the 16px `.ico`, which
 * is below the size floor, so the reader gets an initials chip while the publisher's
 * own page is serving a 180px apple-touch-icon in plain sight. `tldr.tech` is the
 * worked example: both services have 16×16, its own `<head>` declares a 192px icon
 * and a 180×180 apple-touch-icon, and the live endpoint 404'd.
 *
 * The search service's sweep was supposed to cover this and does resolve `tldr.tech`
 * correctly when run by hand. In production it resolved **2 domains out of 41
 * attempts across eight days** where the same code resolves ~40% on a laptop, and
 * its backoff then parks each failure for up to 30 days. So coverage cannot depend
 * on it: this is the same lookup, done in the process that already fetches icons
 * from the internet successfully.
 *
 * ## Why this is not an SSRF hole
 *
 * `followups/newsletter-logo-coverage.md` rejected fetching publisher HTML from this
 * endpoint, and was right about the version it rejected: `/logo` is public and
 * unauthenticated, so letting a caller name the host would make us a request proxy.
 *
 * The fix is not a URL filter, it is a **closed set**. `isCatalogDomain` tests
 * membership of `@nevarro/catalog` — 575 hostnames compiled into the bundle, written
 * by us. A caller cannot add one, so the reachable host set is fixed at build time,
 * exactly like the two hardcoded favicon services. Anything not in the catalog gets
 * no fetch at all.
 */

/** Only ever `<head>`-sized. tldr.tech's homepage is 337KB of body we never read. */
const MAX_HTML_BYTES = 512 * 1024;

/**
 * An apple-touch-icon is a deliberately-made 180px+ mark, where `rel="icon"` is
 * often the 16px favicon the size floor already rejects. Mirrors
 * `_APPLE_TOUCH_RANK` in `services/search/app/logo_resolve.py`.
 */
const APPLE_TOUCH_RANK = 10_000;

const LINK_RE = /<link\b[^>]*>/gi;
const META_RE = /<meta\b[^>]*>/gi;
const ATTR_RE = /([\w:-]+)\s*=\s*["']([^"']*)["']/g;

/**
 * Publisher CDNs we will fetch a declared icon from, beyond the publication's own
 * domain. Mirrors `PUBLISHER_CDN_HOSTS` in `routes/logo.ts` and in
 * `logo_resolve.py` — all three are asserted equal by
 * `tests/publisher-cdn-allowlist-parity.test.ts`, because the two that already
 * existed had silently diverged and cost nine publications their logo.
 */
export const PUBLISHER_CDN_HOSTS: ReadonlySet<string> = new Set(['substackcdn.com']);

function bareHost(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^www\./, '');
}

/** Every hostname the catalog knows, lowercased and `www.`-stripped. */
const CATALOG_DOMAINS: ReadonlySet<string> = new Set(
  publications.map((p) => bareHost(p.domain)).filter(Boolean),
);

/**
 * Whether we are willing to fetch this host's own page.
 *
 * The gate that makes this endpoint safe. Deliberately exact-match on the
 * registrable host we hold — **not** a suffix test. `endsWith('.' + domain)`
 * would let a caller reach any subdomain of any catalogued publisher, which is a
 * much larger set than the one we curated and includes hosts we have never seen.
 */
export function isCatalogDomain(host: string): boolean {
  return CATALOG_DOMAINS.has(bareHost(host));
}

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [, key, value] of tag.matchAll(ATTR_RE)) out[key!.toLowerCase()] = value!;
  return out;
}

/** Largest edge declared in a `sizes` attribute ("180x180", "16x16 32x32"). */
function declaredSize(sizes: string | undefined): number {
  let best = 0;
  for (const token of (sizes ?? '').toLowerCase().split(/\s+/)) {
    const head = token.split('x')[0];
    if (head && /^\d+$/.test(head)) best = Math.max(best, Number(head));
  }
  return best;
}

/**
 * The best icon a page declares about itself, as an absolute https URL, or `null`.
 *
 * Pure, so it is tested from fixture HTML. Ranking mirrors `extract_icon` in
 * `logo_resolve.py`: apple-touch-icon first (by declared size), then `rel="icon"`
 * by declared size, with `og:image` as a last resort because it is usually a wide
 * banner rather than a square mark.
 */
export function pickDeclaredIcon(html: string, domain: string): string | null {
  if (!html) return null;
  const host = bareHost(domain);
  if (!host) return null;
  const base = `https://${host}/`;
  const candidates: { rank: number; href: string }[] = [];

  for (const [tag] of html.matchAll(LINK_RE)) {
    const a = attrs(tag);
    const rel = (a.rel ?? '').toLowerCase();
    const href = (a.href ?? '').trim();
    // A mask-icon is a monochrome silhouette meant to be tinted by the browser —
    // painted as-is it is a solid blob, not a logo.
    if (!href || rel.includes('mask-icon')) continue;
    if (rel.includes('apple-touch-icon')) {
      candidates.push({ rank: APPLE_TOUCH_RANK + declaredSize(a.sizes), href });
    } else if (rel.includes('icon')) {
      candidates.push({ rank: declaredSize(a.sizes), href });
    }
  }

  for (const [tag] of html.matchAll(META_RE)) {
    const a = attrs(tag);
    if ((a.property ?? a.name ?? '').toLowerCase() !== 'og:image') continue;
    const content = (a.content ?? '').trim();
    if (content) candidates.push({ rank: -1, href: content });
  }

  candidates.sort((a, b) => b.rank - a.rank);
  for (const { href } of candidates) {
    let url: URL;
    try {
      // Some sites emit protocol-relative or double-slashed hrefs.
      url = new URL(href.replace('////', '//'), base);
    } catch {
      continue;
    }
    if (url.protocol !== 'https:') continue;
    const iconHost = bareHost(url.hostname);
    const sameSite = iconHost === host || iconHost.endsWith(`.${host}`);
    if (sameSite || PUBLISHER_CDN_HOSTS.has(iconHost)) return url.toString();
  }
  return null;
}

/**
 * Fetch a catalogued publication's homepage and return the icon it declares.
 *
 * `null` for every failure mode — not in the catalog, unreachable, not HTML, or
 * nothing declared. A missing logo is an initials chip, never an error.
 */
export async function declaredIconFor(
  host: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<string | null> {
  if (!isCatalogDomain(host)) return null;

  let response: Response;
  try {
    response = await fetchImpl(`https://${bareHost(host)}/`, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: 'text/html' },
    });
  } catch {
    return null;
  }
  if (!response.ok) return null;
  if (!(response.headers.get('content-type') ?? '').toLowerCase().includes('html')) return null;

  let html: string;
  try {
    // Cap after decoding rather than streaming: `<head>` is at the front, and a
    // hostile 50MB page would otherwise be buffered in full to read six tags.
    const buf = Buffer.from(await response.arrayBuffer());
    html = buf.subarray(0, MAX_HTML_BYTES).toString('utf8');
  } catch {
    return null;
  }
  return pickDeclaredIcon(html, host);
}
