/**
 * Sanitises newsletter HTML for public sharing and rewrites every <img src>
 * to point at the in-process image-proxy route, so recipient IPs never reach
 * the original sender's tracking pixels.
 *
 * Defensive choices:
 *   - Strip <script>, <style>, <link>, <iframe>, <object>, <embed>, <meta>,
 *     and the media elements <video>, <audio>, <track> and <source> (which
 *     load media outside the <img src> rewrite).
 *   - Strip event-handler attributes (on*), the `style` attribute, and the
 *     `background` / `poster` attributes — each fetches a remote resource or
 *     runs behaviour without ever being an <img src>.
 *   - Allowlist URL schemes on href/action/formaction (http, https, mailto);
 *     anything else becomes "#". data: is still allowed for <img>, because
 *     some newsletters inline small assets, but only for image/* mime types.
 *   - Rewrite every <img src> to /s/:token/images?u=<base64url(original)>.
 *
 * Two things worth keeping straight about how much this layer is carrying.
 *
 * It is a *second* pass: everything stored has already been through
 * `email/content-sanitizer.js` (DOMPurify + JSDOM), including web clips. So
 * several rules here should never fire on real data, and that is the point —
 * this file must not silently inherit its guarantees from another module.
 *
 * And it is a regex sanitizer, which is a weaker tool than a parser. What
 * actually makes the share view safe is the client: `IssueBody` renders this
 * into an iframe with neither `allow-scripts` nor `allow-same-origin`, so
 * script cannot run there at all. Treat that sandbox as the security boundary
 * and this file as hygiene — not the other way round.
 */

const STRIP_TAGS = [
  'script',
  'style',
  'link',
  'iframe',
  'object',
  'embed',
  'meta',
  'noscript',
  'base',
  'form',
  // Each loads its `src` from the recipient's browser, outside the <img src>
  // rewrite below. Stored HTML has already lost them in content-sanitizer.js
  // (F-10); stripping them here too keeps this layer self-sufficient.
  'video',
  'audio',
  'track',
];

const STRIP_TAGS_REGEX = new RegExp(
  `<(${STRIP_TAGS.join('|')})\\b[^>]*>[\\s\\S]*?<\\/\\1>|<(${STRIP_TAGS.join('|')})\\b[^>]*\\/?\\s*>`,
  'gi',
);

const EVENT_HANDLER_REGEX = /\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi;

/**
 * Every navigable-URL attribute, matched with its value in any of the three
 * forms HTML permits: double-quoted, single-quoted, or bare.
 *
 * This replaced a regex that only matched `href="javascript:…"` — quoted, and
 * with the scheme flush against the opening quote. `href=javascript:alert(1)`,
 * `href=" javascript:…"` and `href="&#106;avascript:…"` all walked past it.
 * Denylisting one spelling of one scheme was never going to hold; the check
 * below allowlists schemes instead, so a novel encoding fails closed.
 */
const URL_ATTR_REGEX = /\s(href|action|formaction)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi;

/** The only schemes a shared newsletter has any business linking to. */
const ALLOWED_URL_SCHEMES = new Set(['http', 'https', 'mailto']);

/**
 * Attributes that fetch a remote resource without being an `<img src>`, and so
 * were never rewritten through the image proxy. `background` is the legacy
 * table attribute that HTML email uses constantly; `poster` is `<video>`'s
 * preview frame. Both issue a direct request from the reader's browser to the
 * publisher on open — reader IP, user-agent and read time — which is the exact
 * disclosure the image proxy exists to prevent. Dropped rather than proxied:
 * they are decorative in an email body, and a decorative background is not
 * worth a second rewrite path to get wrong.
 */
const REMOTE_LOAD_ATTR_REGEX = /\s(background|poster)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi;

/**
 * The `style` attribute, which fetches remote resources of its own
 * (`background-image:url(…)` is an open beacon that never touches `<img src>`)
 * and can position an invisible full-viewport overlay.
 *
 * `content-sanitizer.js` already drops this at ingestion for both email bodies
 * and web clips, so on today's stored data this line removes nothing — it is
 * here so the share path does not *depend* on that being true upstream. Every
 * other rule in this file is a second layer over the same ingestion pass; this
 * one had been left out of it.
 */
const STYLE_ATTR_REGEX = /\sstyle\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi;

/**
 * `<source>` carries its own `src`/`srcset` and is how `<picture>` and
 * `<video>` load media, entirely outside the `<img src>` rewrite. Removing the
 * element degrades correctly: `<picture>` falls back to the `<img>` it already
 * contains, which *is* proxied.
 */
const SOURCE_TAG_REGEX = /<source\b[^>]*\/?\s*>/gi;

const IMG_SRC_REGEX = /<img\b([^>]*?)\ssrc\s*=\s*("([^"]+)"|'([^']+)')([^>]*)>/gi;
const IMG_SRCSET_REGEX = /\ssrcset\s*=\s*("[^"]*"|'[^']*')/gi;

/** Strip the quotes an HTML attribute value may or may not be wrapped in. */
function unquoteAttr(raw: string): string {
  const first = raw[0];
  if ((first === '"' || first === "'") && raw.endsWith(first) && raw.length >= 2) {
    return raw.slice(1, -1);
  }
  return raw;
}

/** Decode the numeric and named entities a scheme can be smuggled through. */
function decodeEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);?/gi, (_m, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);?/g, (_m, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&colon;/gi, ':')
    .replace(/&tab;/gi, '\t')
    .replace(/&newline;/gi, '\n');
}

/**
 * Whether a URL attribute value is safe to keep.
 *
 * Normalisation order matters and mirrors what a browser does: decode entities
 * first, then drop the whitespace and control characters that browsers ignore
 * inside a scheme (`java\tscript:` navigates). Only then look for the scheme.
 * A value with no scheme is relative, which is fine.
 */
export function isAllowedUrlValue(rawValue: string): boolean {
  // Drop every C0 control plus space — browsers strip these before parsing, so
  // `java\tscript:` and a leading NUL both still navigate. Filtered by code
  // point rather than a character class: a control-character range in a regex
  // literal is unreadable and trips eslint `no-control-regex`.
  const normalized = Array.from(decodeEntities(unquoteAttr(rawValue)))
    .filter((char) => (char.codePointAt(0) ?? 0) > 0x20)
    .join('')
    .toLowerCase();

  const colon = normalized.indexOf(':');
  if (colon === -1) return true;

  // A ':' that appears after a path separator is part of the path, not a
  // scheme — `/a:b` and `?x=a:b` are relative URLs.
  const firstSeparator = normalized.search(/[/?#]/);
  if (firstSeparator !== -1 && firstSeparator < colon) return true;

  return ALLOWED_URL_SCHEMES.has(normalized.slice(0, colon));
}

export interface SanitizeOptions {
  imageProxy: (originalUrl: string) => string;
}

export function sanitizeShareHtml(html: string, opts: SanitizeOptions): string {
  let out = html;

  out = out.replace(STRIP_TAGS_REGEX, '');
  out = out.replace(EVENT_HANDLER_REGEX, '');
  out = out.replace(SOURCE_TAG_REGEX, '');
  out = out.replace(REMOTE_LOAD_ATTR_REGEX, '');
  out = out.replace(STYLE_ATTR_REGEX, '');
  out = out.replace(URL_ATTR_REGEX, (match, attr: string, value: string) =>
    isAllowedUrlValue(value) ? match : ` ${attr}="#"`,
  );

  out = out.replace(IMG_SRC_REGEX, (_match, before, _quoted, dq, sq, after) => {
    const original = (dq ?? sq ?? '').trim();
    if (!original) return '';
    if (original.startsWith('data:')) {
      if (!/^data:image\/(png|jpe?g|gif|webp|svg\+xml);/i.test(original)) return '';
      return `<img${before} src="${original}"${after.replace(IMG_SRCSET_REGEX, '')}>`;
    }
    if (!/^https?:\/\//i.test(original)) return '';
    const proxied = opts.imageProxy(original);
    const cleanAfter = after.replace(IMG_SRCSET_REGEX, '');
    return `<img${before} src="${escapeAttr(proxied)}" loading="lazy" referrerpolicy="no-referrer"${cleanAfter}>`;
  });

  out = out.replace(/<a\b([^>]*)>/gi, (match, attrs) => {
    const cleaned = attrs.replace(/\starget\s*=\s*("[^"]*"|'[^']*')/gi, '');
    return `<a${cleaned} target="_blank" rel="noopener noreferrer nofollow">`;
  });

  return out;
}

export function encodeProxyTarget(url: string): string {
  return Buffer.from(url, 'utf8').toString('base64url');
}

export function decodeProxyTarget(encoded: string): string | null {
  try {
    const decoded = Buffer.from(encoded, 'base64url').toString('utf8');
    if (!/^https?:\/\//i.test(decoded)) return null;
    return decoded;
  } catch {
    return null;
  }
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}
