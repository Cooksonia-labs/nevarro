/**
 * Minimal RSS 2.0 + Atom feed parsing, with no XML dependency.
 *
 * Newsletter feeds are simple and well-formed enough that a tolerant
 * tag-scanner beats pulling in a parser dependency. We only need the handful
 * of fields that make an issue readable: a stable id, a title, a link, the
 * HTML body, and a date. Anything we can't extract degrades to a sensible
 * default rather than throwing — a malformed entry just yields less metadata.
 */

export interface ParsedFeedItem {
  /** Stable per-item id used for dedupe (guid / atom id / link). */
  guid: string;
  title: string;
  /** Canonical URL of the issue, when the feed provides one. */
  link: string | null;
  /** Best available HTML body (content:encoded > content > description/summary). */
  contentHtml: string;
  /** Publication date if parseable, else null. */
  publishedAt: Date | null;
}

/** Strip a single CDATA wrapper if present, otherwise decode XML entities. */
function decodeXmlText(raw: string): string {
  const trimmed = raw.trim();
  const cdata = trimmed.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
  if (cdata) return cdata[1] ?? '';
  return trimmed
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** Inner text of the first `<tag>…</tag>` in `block` (CDATA-aware). */
function extractTag(block: string, tag: string): string | null {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i');
  const m = block.match(re);
  if (!m || m[1] === undefined) return null;
  const decoded = decodeXmlText(m[1]);
  return decoded.length > 0 ? decoded : null;
}

/** Atom `<link href="…"/>`, preferring rel="alternate" / no rel over others. */
function extractAtomLink(block: string): string | null {
  const links = [...block.matchAll(/<link\b([^>]*)\/?>/gi)];
  let fallback: string | null = null;
  for (const m of links) {
    const attrs = m[1] ?? '';
    const href = attrs.match(/href="([^"]*)"/i)?.[1];
    if (!href) continue;
    const rel = attrs.match(/rel="([^"]*)"/i)?.[1];
    if (!rel || rel === 'alternate') return href;
    fallback ??= href;
  }
  return fallback;
}

function parseDate(raw: string | null): Date | null {
  if (!raw) return null;
  const ts = Date.parse(raw);
  return Number.isNaN(ts) ? null : new Date(ts);
}

function bodyFrom(block: string): string {
  return (
    extractTag(block, 'content:encoded') ??
    extractTag(block, 'content') ??
    extractTag(block, 'description') ??
    extractTag(block, 'summary') ??
    ''
  );
}

/**
 * Parse an RSS or Atom document into items, newest first when the feed exposes
 * dates. Returns `[]` for anything it can't recognize rather than throwing.
 */
export function parseFeed(xml: string): ParsedFeedItem[] {
  if (!xml || typeof xml !== 'string') return [];

  const isAtom = /<entry[\s>]/i.test(xml) && !/<item[\s>]/i.test(xml);
  const blockTag = isAtom ? 'entry' : 'item';
  const blocks = [...xml.matchAll(new RegExp(`<${blockTag}\\b[\\s\\S]*?</${blockTag}>`, 'gi'))].map(
    (m) => m[0],
  );

  const items: ParsedFeedItem[] = [];
  for (const block of blocks) {
    const title = extractTag(block, 'title') ?? '(untitled)';
    const link = isAtom ? extractAtomLink(block) : extractTag(block, 'link');
    const guid =
      extractTag(block, 'guid') ?? extractTag(block, 'id') ?? link ?? `${title}:${items.length}`;
    const publishedAt = parseDate(
      extractTag(block, 'pubDate') ??
        extractTag(block, 'published') ??
        extractTag(block, 'updated') ??
        extractTag(block, 'dc:date'),
    );
    items.push({ guid, title, link, contentHtml: bodyFrom(block), publishedAt });
  }

  // Newest first; items without a date keep their document order at the end.
  items.sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0));
  return items;
}

/**
 * The `www.`/apex counterpart of a host, or null when there is nothing to swap.
 *
 * Not cosmetic: a Substack publication on a custom domain serves its feed on
 * `www.` and answers **404** on the apex — no redirect to follow. Measured over
 * the 245-entry seed catalog, 108 publications resolved no feed at all from the
 * apex alone, and 18 of those resolve immediately from `www.`, every one of them
 * full text (median 6 KB–76 KB per item): Astral Codex Ten, Noahpinion, Not
 * Boring, Big Technology, Exponential View, One Useful Thing, The Generalist,
 * The Honest Broker among them — exactly the names a new account subscribes to
 * first.
 */
function altHost(host: string): string | null {
  if (host.startsWith('www.')) return host.slice(4) || null;
  // Only a registrable-looking host gets a `www.` — prefixing a deeper subdomain
  // (`newsletter.example.com`) invents a name that has no reason to exist.
  return host.split('.').length === 2 ? `www.${host}` : null;
}

/**
 * Candidate feed URLs to try for a newsletter, most-likely first. Substack and
 * Beehiiv expose `/feed`; many others use `/rss` or `/feed.xml`. We try a small
 * fixed set and stop at the first that parses to ≥1 item.
 */
export function deriveFeedUrls(domain: string, explicitFeedUrl?: string | null): string[] {
  const urls: string[] = [];
  if (explicitFeedUrl) urls.push(explicitFeedUrl);
  const host = domain.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (host) {
    // Kept small + ordered by prevalence (Substack/Ghost/Beehiiv use /feed) so a
    // feedless domain can't stack many sequential fetch timeouts.
    urls.push(`https://${host}/feed`, `https://${host}/rss`, `https://${host}/feed.xml`);
    // The `www.` swap goes **after** all three, not interleaved, so nothing that
    // resolves today gets slower — only a domain already headed for "no feed"
    // pays the extra hops, and for 17% of them it is the difference between an
    // empty subscription and eight full editions.
    const alt = altHost(host);
    if (alt) urls.push(`https://${alt}/feed`, `https://${alt}/rss`);
  }
  // De-dupe while preserving order.
  return [...new Set(urls)];
}
