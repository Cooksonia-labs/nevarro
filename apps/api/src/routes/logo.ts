import { createHash } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync } from 'fastify';
import { imageWidth } from '../services/image-size.js';
import { renderMonogramPng } from '../services/logo-monogram.js';
import { normalizeLogo } from '../services/logo-normalize.js';
import { declaredIconFor } from '../services/publisher-icon.js';
import { guardedFetch } from '../utils/net-guard.js';

const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // serve a resolved logo for a week
const NEGATIVE_TTL_MS = 60 * 60 * 1000; // remember a miss for an hour (avoid hammering upstream)
const MAX_BYTES = 512 * 1024; // a favicon is tiny; anything bigger is not a logo
const FETCH_TIMEOUT_MS = 8000;
const MAX_CACHE_ENTRIES = 4000;

/**
 * The size we ask upstream for. Always the largest on offer: we serve one
 * payload to every render size and let the browser downscale, which looks far
 * better than upscaling and keeps a single cache entry per host.
 */
const UPSTREAM_SIZE = 256;

/**
 * Smallest icon we're willing to serve. Below this floor the client's
 * colour-coded initials chip is the better mark, so we 404 and let it fall back
 * rather than ship a mark that reads as mush.
 *
 * This doubles as a backstop for a placeholder we fail to recognise: Google's
 * globe is 16×16, so it can never clear the floor even if its bytes change and
 * `GOOGLE_GLOBE_SHA256` stops matching.
 *
 * **Was 33 — deliberately lowered to 32, don't round it back up.** 33 was set to
 * keep a 32px mark from being upscaled into a 36–48px chip, but 32×32 is the
 * single most common favicon size, so the floor was rejecting a *real* logo for
 * roughly one newsletter in eighteen (`morningbrew.com`, `bankless.com`,
 * `this-week-in-rust.org`… all have a genuine 32px mark and all fell back to
 * initials). A slightly soft real logo beats initials; a 16px one does not, so
 * the floor stays above 16 and the globe backstop above survives intact.
 */
const MIN_USABLE_WIDTH = 32;

// A plausible registrable hostname: labels of a–z/0–9/hyphen, at least one dot,
// a 2+ char TLD, ≤253 chars total. We only ever interpolate this into a fixed
// upstream host (as a query param or a fixed path segment), so there is no SSRF
// surface — this guard just keeps junk out of the cache and upstream.
const DOMAIN_RE = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/**
 * Google serves a generic **globe** with a 200 for any domain it has no icon
 * for. The payload is byte-identical across every unknown domain *and* every
 * requested size, so a SHA-256 of the body is an exact "this is a miss" test.
 *
 * This is the whole reason the proxy can use Google at all. A browser `<img>`
 * can't tell a globe from a real logo (it's a successful load, so `onError`
 * never fires) — which is why the original client-side implementation had to
 * avoid Google entirely. Server-side we can just hash it.
 */
const GOOGLE_GLOBE_SHA256 = '59bfe9bc385ad69f50793ce4a53397316d7a875a7148a63c16df9b674c6cda64';

interface IconSource {
  name: string;
  url: (host: string) => string;
  /** Body hash the service returns *instead of* a 404 when it has no icon. */
  placeholderSha256?: string;
}

/**
 * Both services are queried in parallel and the highest-resolution result wins.
 * They disagree constantly and neither dominates on coverage: Google usually has
 * a 128–256px mark where DuckDuckGo only has the site's 16/32px `.ico`, but DDG
 * covers some domains Google returns a globe for. Asking both costs one extra
 * request per domain per week (results are cached) and is the difference between
 * a crisp logo and a blurry one.
 */
const SOURCES: IconSource[] = [
  {
    name: 'google',
    url: (host) =>
      `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=${UPSTREAM_SIZE}`,
    placeholderSha256: GOOGLE_GLOBE_SHA256,
  },
  {
    name: 'duckduckgo',
    url: (host) => `https://icons.duckduckgo.com/ip3/${encodeURIComponent(host)}.ico`,
  },
];

/**
 * Hosts we will fetch a *stored* logo URL from.
 *
 * The two services above are fixed hosts, which is the entire reason this route
 * has no SSRF surface. A catalog `logo_url` is a URL from another service's
 * table, so it can't inherit that argument for free — allowlisting the CDN it is
 * expected to live on restores it exactly: a poisoned or mistaken row can only
 * ever point us at a host we already talk to. Substack serves every publication
 * logo from `substackcdn.com`.
 */
const PUBLISHER_CDN_HOSTS: ReadonlySet<string> = new Set(['substackcdn.com']);

/**
 * The stored URL if we're willing to fetch it, else `null`.
 *
 * Two ways in. Either the URL is on a publisher CDN above, or **it is served by
 * the newsletter's own domain** — `example.com/apple-touch-icon.png`, or
 * `assets.example.com/logo.png`, for the row keyed on `example.com`. The search
 * service's sweep reads a site's own `<link rel="apple-touch-icon">`, and those
 * marks live on the site itself.
 *
 * That second rule does not widen the SSRF surface. Rows are written only by our
 * own sweep over our own catalog, so the set of reachable URLs is exactly what we
 * put there; a caller hitting this public endpoint cannot introduce one. Icons on
 * unrelated third-party asset hosts are still refused — the sweep drops them for
 * the same reason rather than storing something we'd ignore.
 */
export function allowedPublisherLogoUrl(
  raw: string | null | undefined,
  domain?: string,
): string | null {
  if (!raw) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  if (PUBLISHER_CDN_HOSTS.has(host)) return parsed.toString();

  const root = (domain ?? '').toLowerCase().replace(/^www\./, '');
  if (root && (host === root || host.endsWith(`.${root}`))) return parsed.toString();
  return null;
}

export type LogoUrlLookup = (host: string) => Promise<string | null>;

/**
 * The publisher logo the search service recorded for a domain.
 *
 * `search_newsletter_logo` is owned by the Python search service (see
 * `services/search/app/logo_store.py`), which shares our `DATABASE_URL` — hence
 * the raw query rather than a Prisma model. A database the search service has
 * never touched simply has no such table, and a missing logo table is not an
 * error for logo resolution: any failure here just means "no stored logo" and
 * the favicon services carry the request on their own.
 */
/**
 * Whether the publisher-logo table has ever answered. Module-level so the warning
 * below is logged once per process rather than once per image request.
 */
export const publisherLogoState: { status: 'unknown' | 'ok' | 'missing' | 'error' } = {
  status: 'unknown',
};

/** Postgres `undefined_table` — the search service has never run against this DB. */
const UNDEFINED_TABLE = '42P01';

function catalogLogoLookup(
  prisma: PrismaClient,
  log?: { warn: (msg: string) => void },
): LogoUrlLookup {
  return async (host) => {
    try {
      const rows = await prisma.$queryRaw<{ logo_url: string | null }[]>`
        SELECT logo_url FROM search_newsletter_logo WHERE domain = ${host} LIMIT 1
      `;
      publisherLogoState.status = 'ok';
      return rows[0]?.logo_url ?? null;
    } catch (error) {
      // A missing table still means "no stored logo" — the favicon services carry
      // the request on their own, so this must not fail the response. But it must
      // not be *silent* either: this is the only table the API borrows from
      // another service, and a bare `catch { return null }` made "the search
      // service never created this table here" completely indistinguishable from
      // "this domain has no logo", for every domain, forever, with nothing logged.
      const code = (error as { code?: string } | null)?.code;
      const next = code === UNDEFINED_TABLE ? 'missing' : 'error';
      if (publisherLogoState.status !== next) {
        publisherLogoState.status = next;
        log?.warn(
          next === 'missing'
            ? 'publisher logos are disabled: search_newsletter_logo is not in this database, so every stored publisher mark is being skipped'
            : `publisher logo lookup failed (${code ?? 'unknown'}); stored publisher marks are being skipped`,
        );
      }
      return null;
    }
  };
}

interface Hit {
  buf: Buffer;
  contentType: string;
  expires: number;
}
interface Miss {
  miss: true;
  expires: number;
}
type Entry = Hit | Miss;

const cache = new Map<string, Entry>();

function remember(key: string, entry: Entry): void {
  // Map preserves insertion order — evict the oldest when we hit the cap.
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, entry);
}

/** Normalise a raw `domain` query into a bare host, or null if it isn't one. */
export function normalizeLogoHost(raw: string | undefined): string | null {
  if (!raw) return null;
  const host = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .split('/')[0]!
    .split('?')[0]!
    .split(':')[0]!;
  return DOMAIN_RE.test(host) ? host : null;
}

/** A usable logo from one source, ranked by `width` (0 = unmeasurable format). */
interface Candidate {
  buf: Buffer;
  contentType: string;
  width: number;
}

/**
 * `null` = the source cleanly has no icon (404, a placeholder, a non-image, or
 * junk). `'error'` = the source was unreachable, which is *not* evidence the
 * domain has no logo — so we must not negative-cache on it.
 */
type SourceResult = Candidate | null | 'error';

async function fetchFromSource(
  source: IconSource,
  host: string,
  fetchImpl: typeof fetch,
): Promise<SourceResult> {
  let upstream: Response;
  try {
    upstream = await fetchImpl(source.url(host), {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { accept: 'image/*' },
    });
  } catch {
    return 'error';
  }

  const contentType = upstream.headers.get('content-type') ?? '';
  if (!upstream.ok || !contentType.toLowerCase().startsWith('image/')) return null;

  let buf: Buffer;
  try {
    buf = Buffer.from(await upstream.arrayBuffer());
  } catch {
    return 'error';
  }
  if (buf.byteLength === 0 || buf.byteLength > MAX_BYTES) return null;

  if (source.placeholderSha256) {
    const digest = createHash('sha256').update(buf).digest('hex');
    if (digest === source.placeholderSha256) return null;
  }

  const width = imageWidth(buf);
  if (width !== null && width < MIN_USABLE_WIDTH) return null;
  // An unmeasurable format (SVG, and any WebP variant `image-size.ts` can't read)
  // is still a real logo, so keep it — ranked *at* the floor rather than at zero.
  //
  // Zero was wrong in a way that only bit the good candidates: every measured
  // candidate that survives is ≥ MIN_USABLE_WIDTH by definition, so a
  // width-0 candidate lost to all of them. A publication's own 900px mark served
  // as SVG therefore lost to its 32px favicon. At the floor it ties the weakest
  // measured candidate and loses only to a genuinely larger one, which is the
  // honest ordering for "real logo, resolution unknown".
  return { buf, contentType, width: width ?? MIN_USABLE_WIDTH };
}

/**
 * `GET /logo?domain=example.com&sz=128` — a newsletter's logo, resolved from
 * public icon services **server-side** and served from our own origin. The
 * browser only ever talks to us, so which newsletters a user reads never leaks
 * to a third party (the whole point of proxying rather than pointing an `<img>`
 * straight at an icon service). Public + unauthenticated: the landing page needs
 * it, and it only exposes public brand marks keyed by domain.
 *
 * Every source is queried in parallel and the **highest-resolution** result wins
 * — see `SOURCES`. A source with no icon is skipped (Google's globe placeholder
 * is detected by hash), and when no source has one we 404 so the client falls
 * back to its colour-coded initials chip rather than showing a globe.
 *
 * `sz` is advisory and kept for URL compatibility: we always serve the best
 * available mark and let the browser scale it down, so the payload doesn't vary
 * by size and the cache is keyed on the host alone.
 *
 * Resolved logos are cached in-process for a week and served with a long
 * `Cache-Control` so the browser/CDN carry the real load. Misses are briefly
 * negative-cached so we don't hammer upstream for the same unknown domain.
 */
export function logoRoutes(
  options: {
    fetchImpl?: typeof fetch;
    /** Overrides the catalog lookup in tests so they never touch a database. */
    lookupLogoUrl?: LogoUrlLookup;
    prisma?: PrismaClient;
  } = {},
): FastifyPluginAsync {
  // Guarded: catalog logo URLs and publisher pages are third-party, and this
  // fetch follows redirects, so every hop must connect only to public hosts.
  const fetchImpl = options.fetchImpl ?? guardedFetch;

  return async (app) => {
    const prisma = options.prisma;
    const lookupLogoUrl =
      options.lookupLogoUrl ?? (prisma ? catalogLogoLookup(prisma, app.log) : async () => null);

    app.get('/logo', async (request, reply) => {
      const query = request.query as { domain?: string; fallback?: string; name?: string };
      const host = normalizeLogoHost(query.domain);
      if (!host) {
        return reply.status(400).send({ error: 'Bad Request', message: 'invalid domain' });
      }

      const cacheHeaders = (contentType: string) =>
        reply
          .header('content-type', contentType)
          .header('cache-control', 'public, max-age=604800, immutable')
          .header('x-content-type-options', 'nosniff');

      const send = (hit: Hit) => cacheHeaders(hit.contentType).send(hit.buf);

      /**
       * How a miss is answered.
       *
       * The web client wants the 404: its `<img>`'s `onError` fires and
       * `NewsletterLogo` swaps in the initials chip itself. A mail client has no
       * JavaScript and cannot do that — it draws its own broken-image glyph over
       * the alt text instead, which reads as a bug on the ~6% of publications
       * that have no icon anywhere. So a caller that cannot handle a 404 asks
       * for `fallback=monogram` and gets a picture of the chip.
       *
       * Deliberately **not** put in `cache`, which is keyed on host alone while
       * this varies with `name` — one reader's chip would otherwise be served
       * for a differently-named sender on the same domain.
       */
      const miss = async () => {
        if (query.fallback !== 'monogram') {
          return reply.status(404).send({ error: 'Not Found' });
        }
        // The name only ever contributes two characters; the cap is to bound
        // what an unauthenticated caller can hand the rasteriser, not the glyphs.
        const name = (query.name ?? '').slice(0, 200) || host;
        return cacheHeaders('image/png').send(await renderMonogramPng(host, name));
      };

      const cached = cache.get(host);
      if (cached && cached.expires > Date.now()) {
        if ('miss' in cached) return miss();
        return send(cached);
      }

      // The publisher's own logo, when the search catalog knows one, competes
      // alongside the favicon services rather than short-circuiting them — it
      // still has to win on measured width like everything else.
      const publisherUrl = allowedPublisherLogoUrl(await lookupLogoUrl(host), host);
      const sources = publisherUrl
        ? [{ name: 'publisher', url: () => publisherUrl }, ...SOURCES]
        : SOURCES;

      const results = await Promise.all(sources.map((s) => fetchFromSource(s, host, fetchImpl)));
      const candidates = results.filter((r): r is Candidate => r !== null && r !== 'error');

      // Last resort: the mark the publication declares on its own page.
      //
      // Only reached when nothing above produced a usable candidate, because it
      // costs an extra page fetch and the favicon services answer for ~95% of the
      // catalog. Gated on catalog membership, which is what keeps a public
      // endpoint from being a request proxy — see `services/publisher-icon.ts`.
      // This is the difference between TLDR showing its 180px mark and showing
      // "TL" in a coloured square.
      if (candidates.length === 0) {
        const declared = allowedPublisherLogoUrl(
          await declaredIconFor(host, fetchImpl, FETCH_TIMEOUT_MS),
          host,
        );
        if (declared) {
          const found = await fetchFromSource(
            { name: 'declared', url: () => declared },
            host,
            fetchImpl,
          );
          if (found !== null && found !== 'error') candidates.push(found);
        }
      }

      if (candidates.length === 0) {
        // Only remember a miss when at least one source actually answered.
        // If every source was unreachable this tells us nothing about the domain.
        if (results.every((r) => r === 'error')) {
          return reply.status(502).send({ error: 'Bad Gateway', message: 'logo fetch failed' });
        }
        remember(host, { miss: true, expires: Date.now() + NEGATIVE_TTL_MS });
        return miss();
      }

      const best = candidates.reduce((a, b) => (b.width > a.width ? b : a));

      // Polish the winner into a uniform chip-ready mark (margin trimmed, the
      // brand's own field colour flooded to the edges). Best-effort: if it fails
      // we still have a perfectly good logo, so serve the original bytes. Done
      // once per host per week — the result is what goes in the cache.
      const normalized = await normalizeLogo(best.buf);

      // A mark with no opaque pixels loads fine and paints nothing — an empty
      // bordered box the client can't detect, because `onError` never fires on a
      // successful load. Treat it as a miss so the initials chip takes over.
      if (normalized?.blank) {
        remember(host, { miss: true, expires: Date.now() + NEGATIVE_TTL_MS });
        return miss();
      }

      const hit: Hit = {
        buf: normalized?.buf ?? best.buf,
        contentType: normalized?.contentType ?? best.contentType,
        expires: Date.now() + CACHE_TTL_MS,
      };
      remember(host, hit);
      return send(hit);
    });
  };
}
