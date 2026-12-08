/**
 * Regenerate the raster brand assets from the Nevarro folded-paper "N" mark.
 * Run: `node scripts/gen-brand-assets.mjs`
 *
 * Source of truth for the mark is the monogram geometry below (same as
 * packages/ui/src/brand/logo.tsx + apps/web/public/favicon.svg). Only the
 * PNGs that platforms can't take as SVG are generated here.
 */
import sharp from 'sharp';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const BLUE = '#0061ff';
const BLUE_DEEP = '#0052d9';
const NAVY = '#0a2540';
const ICE = '#bfd9ff';
const SLATE_BG = '#f8fafc';
const INK = '#111e30';
const MUTED = '#475569';
// Folded-paper "N" in the brand kit's native coordinates (x 45-200, y 25-195).
// Kept in sync with packages/ui/src/brand/logo.tsx + apps/web/public/favicon.svg.
const MONOGRAM_PATHS = `
    <path d="M 45,25 L 95,25 L 95,195 L 45,195 Z" fill="${BLUE}"/>
    <path d="M 95,25 L 95,95 L 150,195 L 150,125 Z" fill="${BLUE_DEEP}"/>
    <path d="M 150,25 L 172,25 L 200,53 L 200,195 L 150,195 Z" fill="${BLUE}"/>
    <path d="M 95,25 L 95,95 L 116,78 Z" fill="${NAVY}"/>
    <path d="M 150,195 L 150,125 L 129,142 Z" fill="${NAVY}"/>
    <path d="M 172,25 L 200,53 L 172,53 Z" fill="${ICE}"/>`;

// The mark's native bounding box, used as a tight square-ish viewBox.
const markSvg = () =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="37.5 15 170 190">${MONOGRAM_PATHS}</svg>`;

function hexRgba(hex) {
  const n = parseInt(hex.slice(1), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, alpha: 1 };
}

/** Mark centered on a (optional) solid background. `content` = mark fraction. */
async function iconBuffer({ size, bg, content }) {
  const markPx = Math.round(size * content);
  const mark = await sharp(Buffer.from(markSvg())).resize(markPx, markPx).png().toBuffer();
  const base = sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: bg ? hexRgba(bg) : { r: 0, g: 0, b: 0, alpha: 0 },
    },
  });
  return base
    .composite([{ input: mark, gravity: 'center' }])
    .png()
    .toBuffer();
}

async function icon({ size, bg, content, out }) {
  writeFileSync(join(root, out), await iconBuffer({ size, bg, content }));
  console.log('  wrote', out, `(${size}x${size})`);
}

/**
 * favicon.ico with PNG-compressed members (valid since Vista; every current
 * browser accepts it). Safari does not load SVG favicons, so the .ico is what
 * its tab icon actually uses.
 */
async function faviconIco(sizes, out) {
  const pngs = [];
  for (const size of sizes) pngs.push(await iconBuffer({ size, bg: null, content: 1 }));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(pngs.length, 4);
  const entries = [];
  let offset = 6 + 16 * pngs.length;
  pngs.forEach((png, i) => {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(sizes[i] === 256 ? 0 : sizes[i], 0); // width
    entry.writeUInt8(sizes[i] === 256 ? 0 : sizes[i], 1); // height
    entry.writeUInt8(0, 2); // palette colors
    entry.writeUInt8(0, 3); // reserved
    entry.writeUInt16LE(1, 4); // color planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += png.length;
    entries.push(entry);
  });
  writeFileSync(join(root, out), Buffer.concat([header, ...entries, ...pngs]));
  console.log('  wrote', out, `(${sizes.join('/')})`);
}

/**
 * Safari pinned-tab mask: a single-color silhouette (Safari recolors it via
 * the <link rel="mask-icon"> color attribute), so the fold shadows and
 * dog-ear are dropped and the right stem is a plain rectangle.
 */
function pinnedTabSvg(out) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="37.5 15 170 190">
    <path d="M 45,25 L 95,25 L 95,195 L 45,195 Z" fill="#000"/>
    <path d="M 95,25 L 95,95 L 150,195 L 150,125 Z" fill="#000"/>
    <path d="M 150,25 L 200,25 L 200,195 L 150,195 Z" fill="#000"/>
</svg>
`;
  writeFileSync(join(root, out), svg);
  console.log('  wrote', out, '(mask)');
}

function webManifest(out) {
  const manifest = {
    name: 'Nevarro',
    short_name: 'Nevarro',
    icons: [
      { src: '/android-chrome-192x192.png', sizes: '192x192', type: 'image/png' },
      { src: '/android-chrome-512x512.png', sizes: '512x512', type: 'image/png' },
      {
        src: '/maskable-icon-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
    theme_color: BLUE,
    background_color: SLATE_BG,
    display: 'standalone',
  };
  writeFileSync(join(root, out), JSON.stringify(manifest, null, 2) + '\n');
  console.log('  wrote', out, '(manifest)');
}

/** 1200x630 social card: mark + wordmark + tagline on a slate sheet. */
async function ogImage(out) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="${SLATE_BG}"/>
  <rect width="1200" height="10" fill="${BLUE}"/>
  <g transform="translate(110 195) scale(1.4) translate(-45 -25)">
    ${MONOGRAM_PATHS}
  </g>
  <text x="355" y="300" font-family="Helvetica, Arial, sans-serif" font-size="96" font-weight="700" fill="${INK}">neva<tspan fill="${BLUE}">rr</tspan>o</text>
  <text x="358" y="368" font-family="Helvetica, Arial, sans-serif" font-size="34" font-weight="400" fill="${MUTED}">Discover and read newsletters worth your time.</text>
</svg>`;
  await sharp(Buffer.from(svg)).png().toFile(join(root, out));
  console.log('  wrote', out, '(1200x630)');
}

await icon({ size: 180, bg: SLATE_BG, content: 0.66, out: 'apps/web/public/apple-touch-icon.png' });
await faviconIco([16, 32, 48], 'apps/web/public/favicon.ico');
pinnedTabSvg('apps/web/public/safari-pinned-tab.svg');
webManifest('apps/web/public/site.webmanifest');
await icon({
  size: 192,
  bg: SLATE_BG,
  content: 0.66,
  out: 'apps/web/public/android-chrome-192x192.png',
});
await icon({
  size: 512,
  bg: SLATE_BG,
  content: 0.66,
  out: 'apps/web/public/android-chrome-512x512.png',
});
await icon({
  size: 512,
  bg: SLATE_BG,
  content: 0.55,
  out: 'apps/web/public/maskable-icon-512x512.png',
});
await icon({ size: 1024, bg: SLATE_BG, content: 0.62, out: 'apps/mobile/assets/icon.png' });
await icon({ size: 1024, bg: null, content: 0.5, out: 'apps/mobile/assets/adaptive-icon.png' });
await icon({ size: 48, bg: SLATE_BG, content: 0.7, out: 'apps/mobile/assets/favicon.png' });
await icon({ size: 1024, bg: SLATE_BG, content: 0.4, out: 'apps/mobile/assets/splash.png' });
await ogImage('apps/web/public/og-image.png');

// MV3 browser-extension toolbar/store icons (referenced by manifest.json).
mkdirSync(join(root, 'apps/extension/icons'), { recursive: true });
for (const size of [16, 48, 128]) {
  await icon({ size, bg: SLATE_BG, content: 0.72, out: `apps/extension/icons/icon-${size}.png` });
}

console.log('done.');
