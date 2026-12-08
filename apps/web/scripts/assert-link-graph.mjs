/**
 * Crawl the built site from `/` and prove every indexable page is reachable.
 *
 * A page nobody links to is a page nobody finds. It can sit in the sitemap and
 * still be treated as an afterthought, because a sitemap is a hint and an
 * internal link is a vote — and an orphan is a page the site itself declines to
 * vouch for.
 *
 * This reads the EMITTED HTML rather than the route table, which is the whole
 * point: the route table says what exists, and only the markup says what is
 * actually linked. A page can be generated, listed in the sitemap, and linked
 * from nowhere, and every check that reads the table would call that fine.
 *
 * Usage:  node scripts/assert-link-graph.mjs [dist-dir] [--max-depth N]
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const DIST = args[0] ? resolve(args[0]) : join(WEB_ROOT, 'dist');
const maxDepthArg = process.argv.indexOf('--max-depth');
/** Three clicks from the home page. Deeper than that is functionally buried. */
const MAX_DEPTH = maxDepthArg > -1 ? Number(process.argv[maxDepthArg + 1]) : 3;

if (!existsSync(DIST)) {
  console.error(`assert-link-graph: ${DIST} does not exist — nothing was crawled.`);
  process.exit(1);
}

const SHELL = 'app.html';
const NOT_FOUND = '404.html';

function htmlFilesUnder(dir, prefix = '') {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const abs = join(dir, entry);
    const rel = prefix ? `${prefix}/${entry}` : entry;
    if (statSync(abs).isDirectory()) {
      if (entry === 'assets') continue;
      out.push(...htmlFilesUnder(abs, rel));
    } else if (entry.endsWith('.html')) out.push(rel);
  }
  return out;
}

/** `newsletters/ai.html` → `/newsletters/ai`; `index.html` → `/`. */
const fileToPath = (f) => (f === 'index.html' ? '/' : `/${f.replace(/\.html$/, '')}`);

const files = htmlFilesUnder(DIST).filter((f) => f !== SHELL);
const pages = new Map(files.map((f) => [fileToPath(f), f]));

const isNoindex = (html) => /<meta\s+name="robots"\s+content="noindex/.test(html);

/**
 * Internal links out of one page.
 *
 * Anchors only. A React `<Link>` renders to an `<a href>` in the pre-rendered
 * markup, so this sees exactly what a crawler sees — which is the point: a
 * "link" that only exists as an onClick handler is not a link to anyone but a
 * mouse.
 */
function linksFrom(html) {
  return [...html.matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)]
    .map((m) => m[1])
    .filter((h) => h.startsWith('/'))
    .map((h) => h.split(/[?#]/)[0])
    .map((h) => (h.length > 1 && h.endsWith('/') ? h.slice(0, -1) : h));
}

// BFS from the home page.
const depth = new Map([['/', 0]]);
const queue = ['/'];
while (queue.length > 0) {
  const path = queue.shift();
  const file = pages.get(path);
  if (!file) continue;
  const html = readFileSync(join(DIST, file), 'utf8');
  for (const href of linksFrom(html)) {
    if (depth.has(href)) continue;
    if (!pages.has(href)) continue; // a client-only route (e.g. /signup flows) — not a page here
    depth.set(href, depth.get(path) + 1);
    queue.push(href);
  }
}

const problems = [];
let indexableCount = 0;
let deepest = 0;

for (const [path, file] of pages) {
  if (file === NOT_FOUND) continue;
  const html = readFileSync(join(DIST, file), 'utf8');
  if (isNoindex(html)) continue; // reachable is still nice, but not required
  indexableCount++;

  const d = depth.get(path);
  if (d === undefined) {
    problems.push(`  ORPHAN  ${path} — indexable, in the sitemap, linked from nowhere`);
  } else {
    deepest = Math.max(deepest, d);
    if (d > MAX_DEPTH) {
      problems.push(`  DEEP    ${path} — ${d} clicks from the home page (max ${MAX_DEPTH})`);
    }
  }
}

// Guard the guard: if the crawl found almost nothing, every check above passed
// by having nothing to check. A single-page result means the link extraction
// broke, not that the site is small.
if (depth.size < 10) {
  console.error(
    `assert-link-graph: only reached ${depth.size} page(s) from /. The crawl is broken, ` +
      'not the site — check the anchor extraction before trusting a pass.',
  );
  process.exit(1);
}

if (problems.length > 0) {
  console.error(
    `\nLink graph: ${problems.length} problem(s) over ${indexableCount} indexable pages.\n` +
      `${problems.slice(0, 40).join('\n')}` +
      (problems.length > 40 ? `\n  …and ${problems.length - 40} more` : '') +
      '\n\nAn orphan is a page the site itself declines to vouch for. Link it from ' +
      'somewhere a reader would plausibly be, not from a footer dump.\n',
  );
  process.exit(1);
}

console.log(
  `Link graph OK: ${indexableCount} indexable pages, all reachable from / ` +
    `within ${deepest} click(s) (limit ${MAX_DEPTH}). ${depth.size} pages crawled.`,
);
