import type { StackMetadata } from './stacks-service.js';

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

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * OG SVG for a shared stack — the stack title over a "N newsletters, curated on
 * Nevarro" line. Pure function, no I/O. Mirrors `buildShareOgSvg`.
 */
export function buildStackOgSvg(meta: StackMetadata): string {
  const titleLines = wrap(meta.title, 30, 3);
  const count = `${meta.itemCount} ${meta.itemCount === 1 ? 'newsletter' : 'newsletters'}`;
  const titleY = 230;
  const lineHeight = 64;

  const titleNodes = titleLines
    .map(
      (line, i) =>
        `<text x="80" y="${titleY + i * lineHeight}" font-family="ui-serif, Iowan Old Style, Georgia, serif" font-size="58" font-weight="600" fill="#111e30">${xmlEscape(line)}</text>`,
    )
    .join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
  <rect width="${WIDTH}" height="${HEIGHT}" fill="#f8fafc"/>
  <rect x="0" y="0" width="${WIDTH}" height="8" fill="#0061ff"/>
  <g font-family="ui-sans-serif, -apple-system, BlinkMacSystemFont, sans-serif">
    <text x="80" y="120" font-size="20" font-weight="600" letter-spacing="2" fill="#475569">NEVARRO · NEWSLETTER STACK</text>
    ${titleNodes}
    <text x="80" y="${HEIGHT - 90}" font-size="24" fill="#475569">
      <tspan font-weight="600" fill="#111e30">${xmlEscape(count)}</tspan>
      <tspan dx="12" fill="#475569">·</tspan>
      <tspan dx="12">curated on Nevarro</tspan>
    </text>
    <text x="80" y="${HEIGHT - 54}" font-size="18" fill="#475569">nevarroapp.com — discover and read newsletters worth your time</text>
  </g>
</svg>`;
}

/**
 * OG crawler preview + meta-refresh to the SPA stack page. Slack/iMessage parse
 * the `<meta og:*>` tags; real browsers follow the refresh onward.
 */
export function buildStackPreviewHtml(args: {
  meta: StackMetadata;
  token: string;
  publicBaseUrl: string;
  apiBaseUrl: string;
}): string {
  const { meta, token, publicBaseUrl, apiBaseUrl } = args;
  const title = xmlEscape(meta.title);
  const count = `${meta.itemCount} ${meta.itemCount === 1 ? 'newsletter' : 'newsletters'}`;
  const target = `${publicBaseUrl.replace(/\/$/, '')}/stack/${encodeURIComponent(token)}`;
  const ogImage = `${apiBaseUrl.replace(/\/$/, '')}/stack/${encodeURIComponent(token)}/og.svg`;
  const description = `A stack of ${count}, curated on Nevarro. Subscribe to the whole set in one tap.`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${title} — Nevarro</title>
  <meta name="description" content="${description}" />
  <meta property="og:type" content="website" />
  <meta property="og:title" content="${title}" />
  <meta property="og:description" content="${description}" />
  <meta property="og:image" content="${ogImage}" />
  <meta property="og:url" content="${target}" />
  <meta property="og:site_name" content="Nevarro" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${title}" />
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
