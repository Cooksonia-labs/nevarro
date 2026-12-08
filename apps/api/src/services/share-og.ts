import type { ShareMetadata } from './share-service.js';

const WIDTH = 1200;
const HEIGHT = 630;

/** Wrap `text` at a soft character width, with up to `max` lines. */
function wrap(text: string, perLine: number, max: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (current.length + word.length + 1 <= perLine) {
      current = current ? `${current} ${word}` : word;
    } else {
      if (current) lines.push(current);
      if (lines.length === max - 1) {
        // Last allowed line — pile the rest in and ellipsize.
        const remaining = [word, ...words.slice(words.indexOf(word) + 1)].join(' ');
        const truncated =
          remaining.length > perLine ? `${remaining.slice(0, perLine - 1)}…` : remaining;
        lines.push(truncated);
        return lines;
      }
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * XML-escape user-supplied strings before they hit the SVG body. The
 * SVG escape set is the same as HTML attribute escape: `<`, `>`, `&`,
 * `'`, `"`.
 */
function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Build the OG SVG for a single share. Pure function — no I/O —
 * so it's easy to unit-test. The recipient (Slack / iMessage /
 * Twitter) can render this SVG inline; for platforms that demand
 * PNG, the follow-up is to wrap this with `@resvg/resvg-js` or
 * `@vercel/og`.
 */
export function buildShareOgSvg(meta: ShareMetadata): string {
  const titleLines = wrap(meta.subject, 32, 3);
  const sender = xmlEscape(meta.senderName);
  const domain = xmlEscape(meta.senderDomain);
  const titleY = 220;
  const lineHeight = 64;

  const titleNodes = titleLines
    .map(
      (line, i) =>
        `<text x="80" y="${titleY + i * lineHeight}" font-family="ui-serif, Iowan Old Style, Georgia, serif" font-size="56" font-weight="600" fill="#111e30">${xmlEscape(line)}</text>`,
    )
    .join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
  <rect width="${WIDTH}" height="${HEIGHT}" fill="#f8fafc"/>
  <rect x="0" y="0" width="${WIDTH}" height="8" fill="#0061ff"/>
  <g font-family="ui-sans-serif, -apple-system, BlinkMacSystemFont, sans-serif">
    <text x="80" y="120" font-size="20" font-weight="600" letter-spacing="2" fill="#475569">NEVARRO · SHARED ISSUE</text>
    ${titleNodes}
    <text x="80" y="${HEIGHT - 96}" font-size="22" fill="#475569">
      <tspan font-weight="600" fill="#111e30">${sender}</tspan>
      <tspan dx="12" fill="#475569">·</tspan>
      <tspan dx="12">${domain}</tspan>
    </text>
    <text x="80" y="${HEIGHT - 60}" font-size="18" fill="#475569">nevarroapp.com — discover and read newsletters worth your time</text>
  </g>
</svg>`;
}

/**
 * HTML preview page meant for OG crawlers + a meta-refresh to the
 * SPA. Slack and iMessage hit a URL and parse the `<meta og:*>`
 * tags out of the response; the meta refresh sends real browsers
 * onward to the polished reading view.
 *
 * `publicBaseUrl` is the marketing/auth/share frontend origin
 * (e.g. https://nevarroapp.com); `apiBaseUrl` is where the OG SVG
 * lives so the absolute og:image URL points at the API.
 */
export function buildSharePreviewHtml(args: {
  meta: ShareMetadata;
  token: string;
  publicBaseUrl: string;
  apiBaseUrl: string;
}): string {
  const { meta, token, publicBaseUrl, apiBaseUrl } = args;
  const subject = xmlEscape(meta.subject);
  const sender = xmlEscape(meta.senderName);
  const target = `${publicBaseUrl.replace(/\/$/, '')}/s/${encodeURIComponent(token)}`;
  const ogImage = `${apiBaseUrl.replace(/\/$/, '')}/shares/${encodeURIComponent(token)}/og.svg`;
  const description = `Shared on Nevarro by ${sender}. Click to read.`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${subject} — Nevarro</title>
  <meta name="description" content="${description}" />
  <meta property="og:type" content="article" />
  <meta property="og:title" content="${subject}" />
  <meta property="og:description" content="${description}" />
  <meta property="og:image" content="${ogImage}" />
  <meta property="og:url" content="${target}" />
  <meta property="og:site_name" content="Nevarro" />
  <meta property="article:author" content="${sender}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${subject}" />
  <meta name="twitter:description" content="${description}" />
  <meta name="twitter:image" content="${ogImage}" />
  <meta http-equiv="refresh" content="0; url=${target}" />
  <link rel="canonical" href="${target}" />
</head>
<body>
  <p>Redirecting to <a href="${target}">${target}</a>…</p>
</body>
</html>`;
}
