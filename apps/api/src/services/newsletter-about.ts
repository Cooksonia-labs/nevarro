/**
 * Newsletter "about" enrichment — a short, Wikipedia-style blurb for a
 * discovery result so a reader knows what a newsletter actually is before they
 * subscribe. Everything here is **free** (no paid API).
 *
 * Because no single free source covers every newsletter, `fetchNewsletterAbout`
 * is a cascade that tries each in order and returns the first usable blurb, so
 * the card is never left empty:
 *   1. **Wikipedia** REST summary — factual, third-party, best for the well-known
 *      ones. Guarded so a redirect trap can't mislabel a newsletter (below).
 *   2. **The newsletter's own site `og:description`** — a real, newsletter-specific
 *      blurb for the long tail of own-domain publications Wikipedia doesn't cover.
 *      Hardened against SSRF (https-only, no private hosts, timeout, size cap).
 *   3. **The curated catalog description** we already have — a guaranteed floor
 *      for every catalog newsletter.
 * If somehow none apply (a pure web result with no page, no fetchable site, and
 * no description) the caller falls back to the catalog facts it already shows.
 *
 * Trust matters: the whole point is "know what it really is", so a wrong blurb is
 * worse than none. Two guards:
 *   1. `isRelevant` only accepts a Wikipedia hit when its title/extract actually
 *      mentions the newsletter's name or its known author — this rejects the
 *      redirect traps (e.g. "Morning Brew" → the "Business Insider" article,
 *      whose text mentions neither) while keeping real matches like Stratechery.
 *   2. `mergeAbout` prefers curated catalog facts over anything derived — a
 *      catalog-verified author or founding year always wins.
 *
 * The pure bits (relevance guard, trim, meta parse, host guard, merge) are
 * unit-tested; the network calls take an injectable `fetchImpl` so request
 * shaping is testable with a fake (mirrors ai-voice.ts).
 */

export interface AboutInput {
  name: string;
  domain: string;
  /** The catalog one-liner or a web snippet — grounding + catalog-tier blurb. */
  description?: string | undefined;
  /** Curated writer(s), when we know them — used as the trusted founder. */
  author?: string | undefined;
  /** Curated launch year, when we know it — used as the trusted launch year. */
  founded?: string | undefined;
  category?: string | undefined;
  region?: string | undefined;
}

export interface NewsletterAbout {
  /** 2–3 sentence "what this newsletter is". */
  summary: string;
  /** Who's behind it, or null when unknown (never guessed). */
  founder: string | null;
  /** Year of the first edition, or null when unknown (never guessed). */
  launchYear: string | null;
  /** A few short topic tags (unused by the free sources; kept for the UI). */
  topics: string[];
  /** Attribution link for the blurb (Wikipedia page / the site), else null. */
  sourceUrl: string | null;
  /** Human label for the source: "Wikipedia", a domain, or null for our own copy. */
  sourceLabel: string | null;
}

export interface AboutDeps {
  fetchImpl?: typeof fetch;
}

const asStringOrNull = (v: unknown): string | null =>
  typeof v === 'string' && v.trim().length > 0 ? v.trim() : null;

const SUMMARY_MAX = 360; // chars — keep the hover blurb to ~2 sentences.

/**
 * Let curated facts win over the derived blurb. When the catalog already knows
 * the author or founding year, those are the verified truth — use them.
 */
export function mergeAbout(input: AboutInput, about: NewsletterAbout): NewsletterAbout {
  return {
    ...about,
    founder: asStringOrNull(input.author) ?? about.founder,
    launchYear: asStringOrNull(input.founded) ?? about.launchYear,
  };
}

/** Collapse whitespace and cap to ~2 sentences without cutting mid-word. */
export function trimSummary(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= SUMMARY_MAX) return clean;
  const cut = clean.slice(0, SUMMARY_MAX);
  const lastStop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  if (lastStop > SUMMARY_MAX / 2) return cut.slice(0, lastStop + 1);
  return `${cut.replace(/\s+\S*$/, '')}…`;
}

/** fetch with an abort-based timeout so a slow/hanging source can't stall a hover. */
async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  ms: number,
): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetchImpl(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

// --- Tier 1: Wikipedia REST summary ------------------------------------------

const WIKI_ENDPOINT = 'https://en.wikipedia.org/api/rest_v1/page/summary/';
// Wikipedia asks every client to send a descriptive User-Agent.
const WIKI_USER_AGENT =
  'NevarroNewsletterDiscovery/1.0 (https://nevarroapp.com; newsletter discovery)';
const WIKI_TIMEOUT_MS = 6000;

interface WikiSummary {
  type?: string;
  title?: string;
  extract?: string;
  description?: string;
  content_urls?: { desktop?: { page?: string } };
}

async function fetchWikipediaSummary(
  fetchImpl: typeof fetch,
  name: string,
): Promise<WikiSummary | null> {
  const cleaned = name.trim().replace(/\s+/g, ' ');
  if (!cleaned) return null;
  const res = await fetchWithTimeout(
    fetchImpl,
    `${WIKI_ENDPOINT}${encodeURIComponent(cleaned)}?redirect=true`,
    { headers: { accept: 'application/json', 'user-agent': WIKI_USER_AGENT } },
    WIKI_TIMEOUT_MS,
  );
  if (!res.ok) return null;
  return (await res.json()) as WikiSummary;
}

/**
 * Only trust a Wikipedia hit when its text actually mentions this newsletter —
 * by name or by its known author. `redirect=true` can silently land on a
 * loosely-related article (an acquirer, a namesake), so a hit that mentions
 * neither is treated as no match rather than a mislabelled blurb.
 */
export function isRelevant(extract: string, title: string, input: AboutInput): boolean {
  const hay = `${title} ${extract}`.toLowerCase();
  const name = input.name.trim().toLowerCase();
  if (name.length >= 3 && hay.includes(name)) return true;
  const author = input.author?.trim().toLowerCase();
  if (author && author.length >= 3 && hay.includes(author)) return true;
  return false;
}

async function fetchWikipediaAbout(
  deps: AboutDeps,
  input: AboutInput,
): Promise<NewsletterAbout | null> {
  const summary = await fetchWikipediaSummary(deps.fetchImpl ?? fetch, input.name);
  if (!summary || summary.type !== 'standard') return null;
  const extract = asStringOrNull(summary.extract);
  if (!extract) return null;
  if (!isRelevant(extract, summary.title ?? '', input)) return null;

  const page = summary.content_urls?.desktop?.page ?? null;
  return mergeAbout(input, {
    summary: trimSummary(extract),
    founder: null,
    launchYear: null,
    topics: [],
    sourceUrl: page,
    sourceLabel: page ? 'Wikipedia' : null,
  });
}

// --- Tier 2: the newsletter's own site metadata ------------------------------

const SITE_USER_AGENT = 'Mozilla/5.0 (compatible; NevarroBot/1.0; +https://nevarroapp.com)';
const SITE_TIMEOUT_MS = 5000;
const SITE_MAX_BYTES = 300_000; // cap the HTML we scan for meta tags.
const SITE_MIN_DESC = 40; // a real "about" sentence, not a stray fragment.

/**
 * Reject anything but a public https host. Blocks localhost, `.local`/`.internal`,
 * and IP literals so a hostile catalog/search entry can't point the fetch at an
 * internal address. (DNS-rebinding — a public name resolving to a private IP —
 * is out of scope for v1; the domains come from our own catalog/search.)
 */
export function isFetchableHostname(host: string): boolean {
  const h = host.trim().toLowerCase();
  if (!h || !h.includes('.')) return false;
  if (h === 'localhost' || h.endsWith('.localhost')) return false;
  if (h.endsWith('.local') || h.endsWith('.internal')) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return false; // IPv4 literal
  if (h.includes(':')) return false; // IPv6 literal
  return true;
}

function siteUrlFor(domain: string): URL | null {
  try {
    const u = new URL(/^https?:\/\//i.test(domain) ? domain : `https://${domain}`);
    if (u.protocol !== 'https:') return null;
    if (!isFetchableHostname(u.hostname)) return null;
    return u;
  } catch {
    return null;
  }
}

const NAMED_ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&quot;': '"',
  '&apos;': "'",
  '&lt;': '<',
  '&gt;': '>',
  '&nbsp;': ' ',
};

function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;|&apos;|&lt;|&gt;|&nbsp;|&amp;/g, (m) => NAMED_ENTITIES[m] ?? m);
}

function metaContent(html: string, key: string): string | null {
  const tags = html.match(/<meta\b[^>]*>/gi);
  if (!tags) return null;
  for (const tag of tags) {
    const k = /(?:property|name)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase();
    if (k !== key) continue;
    const content = /content\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1];
    if (content && content.trim()) return content;
  }
  return null;
}

/** Pull the best "about" line out of a page's social/meta tags. */
export function siteDescriptionFromHtml(html: string): string | null {
  const raw =
    metaContent(html, 'og:description') ??
    metaContent(html, 'twitter:description') ??
    metaContent(html, 'description');
  const desc = raw ? decodeEntities(raw).trim() : '';
  return desc || null;
}

async function fetchSiteAbout(deps: AboutDeps, input: AboutInput): Promise<NewsletterAbout | null> {
  const u = siteUrlFor(input.domain);
  if (!u) return null;
  try {
    const res = await fetchWithTimeout(
      deps.fetchImpl ?? fetch,
      u.origin,
      { headers: { accept: 'text/html', 'user-agent': SITE_USER_AGENT }, redirect: 'follow' },
      SITE_TIMEOUT_MS,
    );
    if (!res.ok) return null;
    const html = (await res.text()).slice(0, SITE_MAX_BYTES);
    const desc = siteDescriptionFromHtml(html);
    if (!desc || desc.length < SITE_MIN_DESC) return null;

    const host = u.hostname.replace(/^www\./, '');
    return mergeAbout(input, {
      summary: trimSummary(desc),
      founder: null,
      launchYear: null,
      topics: [],
      sourceUrl: u.origin,
      sourceLabel: host,
    });
  } catch {
    return null;
  }
}

// --- Tier 3: our curated catalog description ---------------------------------

const CATALOG_MIN_DESC = 24;

function buildCatalogAbout(input: AboutInput): NewsletterAbout | null {
  const desc = asStringOrNull(input.description);
  if (!desc || desc.length < CATALOG_MIN_DESC) return null;
  return mergeAbout(input, {
    summary: trimSummary(desc),
    founder: null,
    launchYear: null,
    topics: [],
    sourceUrl: null, // our own copy — no external attribution.
    sourceLabel: null,
  });
}

// --- The cascade -------------------------------------------------------------

async function safe<T>(fn: () => Promise<T | null>): Promise<T | null> {
  try {
    return await fn();
  } catch {
    return null;
  }
}

/**
 * Try each free source in order and return the first usable "about", already
 * merged with curated catalog facts. `null` only when a result has no page, no
 * fetchable site, and no description — the caller then shows the catalog facts.
 */
export async function fetchNewsletterAbout(
  deps: AboutDeps,
  input: AboutInput,
): Promise<NewsletterAbout | null> {
  return (
    (await safe(() => fetchWikipediaAbout(deps, input))) ??
    (await safe(() => fetchSiteAbout(deps, input))) ??
    buildCatalogAbout(input)
  );
}

// --- Cache -------------------------------------------------------------------

/**
 * A tiny in-process cache so a hover is instant after the first view and we
 * don't hit the sources again for the same newsletter. Keyed by domain, TTL'd,
 * and size-capped (oldest evicted first). Durable/shared caching is a
 * follow-up — an in-process map is enough to make the feature useful without a
 * schema migration.
 */
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const CACHE_MAX = 1000;

interface CacheEntry {
  value: NewsletterAbout;
  expires: number;
}

export class AboutCache {
  private map = new Map<string, CacheEntry>();

  constructor(
    private ttlMs = CACHE_TTL_MS,
    private max = CACHE_MAX,
    private now: () => number = Date.now,
  ) {}

  private key(domain: string): string {
    return domain.trim().toLowerCase();
  }

  get(domain: string): NewsletterAbout | undefined {
    const entry = this.map.get(this.key(domain));
    if (!entry) return undefined;
    if (entry.expires <= this.now()) {
      this.map.delete(this.key(domain));
      return undefined;
    }
    return entry.value;
  }

  set(domain: string, value: NewsletterAbout): void {
    const k = this.key(domain);
    this.map.delete(k); // re-insert so it counts as most-recent
    this.map.set(k, { value, expires: this.now() + this.ttlMs });
    while (this.map.size > this.max) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
  }
}
