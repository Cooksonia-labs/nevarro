/**
 * Check what actually landed in `dist`, knowing nothing about how it got there.
 *
 * Deliberately does NOT import `public-meta.ts` or anything else the
 * pre-renderer uses. `scripts/prerender.mjs` already validates its own output
 * against its own inputs, and a checker sharing those inputs can only confirm
 * the pre-renderer agrees with itself — it would pass just as happily if a
 * route were dropped from the table, because then there would be nothing to
 * disagree with. So this restates the contract from the other side: whatever
 * .html files exist, here is what has to be true of them.
 *
 * Usage:  node scripts/assert-prerendered.mjs [dist-dir]
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// `resolve`, not `join(cwd, arg)` — the latter mangles an absolute path into
// `<cwd>/tmp/...`, and the directory then does not exist. Which is survivable
// here only because of the check below: without it, every run against a bad
// path exits non-zero for a reason that has nothing to do with the output, and
// a red-team pass over this script "caught" all five mutations without ever
// reading a file.
const DIST = process.argv[2] ? resolve(process.argv[2]) : join(WEB_ROOT, 'dist');

if (!existsSync(DIST)) {
  console.error(`assert-prerendered: ${DIST} does not exist — nothing was checked.`);
  process.exit(1);
}

/**
 * app.html is the SPA shell, checked separately — index.html is the
 * pre-rendered home page. That swap is the whole reason the shell has its own
 * filename: Caddy serves it for every client-only route, and if it were still
 * index.html those routes would paint the marketing hero for a frame.
 */
const SHELL = 'app.html';

/**
 * The 404 must claim NO canonical — it renders for arbitrary URLs, so one would
 * tell a crawler that every mistyped path is a real page. Every other page must
 * claim exactly one.
 */
const NOT_FOUND = '404.html';
/**
 * Re-declared, not imported: this script runs against the built `dist` and has
 * no path back into `src`. So it is a SECOND copy of
 * `apps/web/src/lib/page-meta.ts`'s `DEFAULT_TITLE` / `DEFAULT_DESCRIPTION`
 * (a third pair lives in `apps/web/index.html`), and all of them must move
 * together.
 *
 * Read that as a hazard, not a chore. These strings are used below as a
 * sentinel meaning "this page's meta never resolved". If `page-meta.ts` changes
 * and this does not, the comparison stops matching anything and the check
 * silently becomes incapable of failing — no error, green CI, and the duplicate
 * -description bug it exists to catch ships. Prove it still bites after any
 * edit: point one page's meta at the new default and confirm this script fails.
 */
const DEFAULT_TITLE = 'Nevarro';
const DEFAULT_DESCRIPTION =
  "A newsletter reader and discovery app. Find newsletters you'll actually read, keep them in one place, and read them without the rest of your inbox.";
const MIN_ROOT_BYTES = 2000;

const problems = [];
const fail = (file, message) => problems.push(`  ${file}: ${message}`);

/**
 * Everything inside `<div id="root">`.
 *
 * Not a regex. `<div id="root">([\s\S]*?)</div>` is the obvious one and it is
 * wrong: non-greedy, it stops at the first NESTED `</div>`, so a 37 KB page
 * measured 1497 bytes and tripped the "this is a shell" check. Greedy is wrong
 * the other way — it would swallow past the root div if anything followed. The
 * root div is the last element before the module script, so its closer is the
 * document's last `</div>`.
 */
function rootContent(html) {
  const open = html.indexOf('<div id="root">');
  const close = html.lastIndexOf('</div>');
  if (open === -1 || close === -1 || close < open) return undefined;
  return html.slice(open + '<div id="root">'.length, close);
}
const titleOf = (html) => /<title>([\s\S]*?)<\/title>/.exec(html)?.[1];
/**
 * Read `noindex` back out of the EMITTED html rather than importing the route
 * table. Same principle as the rest of this file: a checker that shares the
 * generator's inputs can only confirm the generator agrees with itself.
 */
const isNoindex = (html) => /<meta\s+name="robots"\s+content="noindex/.test(html);
const descOf = (html) => /<meta\s+name="description"\s+content="([^"]*)"/.exec(html)?.[1];

/**
 * Walk, do not readdir. The directory pages nest — newsletters/ai.html,
 * newsletters/ai/page/2.html, newsletter/stratechery.html — and a flat
 * readdirSync sees none of them. That would not have failed: it would have
 * quietly checked the eight top-level pages and reported success over 262
 * unchecked ones, which is the exact shape of a gate that cannot fail.
 */
function htmlFilesUnder(dir, prefix = '') {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const abs = join(dir, entry);
    const rel = prefix ? `${prefix}/${entry}` : entry;
    if (statSync(abs).isDirectory()) {
      if (entry === 'assets') continue;
      out.push(...htmlFilesUnder(abs, rel));
    } else if (entry.endsWith('.html')) {
      out.push(rel);
    }
  }
  return out;
}

const htmlFiles = htmlFilesUnder(DIST);
const pages = htmlFiles.filter((f) => f !== SHELL);

// Guard the guard. With no pre-rendered files every loop below is a no-op and
// this script reports success over a build that pre-rendered nothing at all.
if (!htmlFiles.includes(SHELL)) {
  fail(SHELL, 'the SPA shell is missing from dist — every client route 404s');
}
if (pages.length === 0) {
  fail('dist', 'no pre-rendered pages found. The build step silently did nothing.');
}

// The shell must stay a shell. If a pre-rendered page were written over
// index.html, every hard refresh of an authed route would paint marketing copy
// for a frame before React wiped it.
if (htmlFiles.includes(SHELL)) {
  const shell = readFileSync(join(DIST, SHELL), 'utf8');
  const root = rootContent(shell);
  if (root === undefined) {
    fail(SHELL, 'has no <div id="root"> — the template changed shape');
  } else if (root.trim() !== '') {
    fail(SHELL, `root div is not empty (${root.length} bytes) — it was pre-rendered over`);
  }
}

for (const file of pages) {
  const html = readFileSync(join(DIST, file), 'utf8');
  const title = titleOf(html);
  const description = descOf(html);
  const root = rootContent(html);

  if (!title) fail(file, 'has no <title>');
  else if (title === DEFAULT_TITLE) {
    fail(file, `<title> is still the default "${DEFAULT_TITLE}" — it would duplicate every page`);
  }

  if (!description) fail(file, 'has no <meta name="description">');
  else if (description === DEFAULT_DESCRIPTION) {
    fail(file, 'description is still the index.html default');
  }

  if (root === undefined) {
    fail(file, 'has no <div id="root">');
  } else if (root.length < MIN_ROOT_BYTES) {
    fail(file, `root div holds only ${root.length} bytes — this is a shell, not a page`);
  }

  if (html.includes('data-testid="loading-state"')) {
    fail(file, 'contains a LoadingState — a spinner was pre-rendered instead of the page');
  }
  if (html.includes('stopped working')) {
    fail(file, 'contains the PageBoundary fallback — the page threw while rendering');
  }

  // A noindex page must NOT claim a canonical: we are not asking anyone to
  // index it, so it has no business nominating a preferred URL for itself.
  const canonicals = (html.match(/rel="canonical"/g) ?? []).length;
  const wanted = file === NOT_FOUND || isNoindex(html) ? 0 : 1;
  if (canonicals !== wanted) {
    fail(
      file,
      `has ${canonicals} canonical links, expected exactly ${wanted}` +
        (wanted === 0 ? ' — a 404 renders for arbitrary URLs and must not claim one' : ''),
    );
  }
}

if (!htmlFiles.includes(NOT_FOUND)) {
  fail(NOT_FOUND, 'is missing — Caddy rewrites unknown paths to it, so every 404 would break');
}

// Two pages sharing a title is the duplicate-content problem this whole effort
// exists to fix, arriving through the back door.
const byTitle = new Map();
for (const file of pages) {
  const title = titleOf(readFileSync(join(DIST, file), 'utf8')) ?? '(none)';
  byTitle.set(title, [...(byTitle.get(title) ?? []), file]);
}
for (const [title, files] of byTitle) {
  if (files.length > 1) fail(files.join(', '), `share the title "${title}"`);
}

// The sitemap, checked from the other side: every URL in it must correspond to
// a page this build actually emitted. Derived independently of the table the
// generator used — the point is to catch the generator listing something that
// is not there, which comparing the table to itself never would. A sitemap
// entry that 404s is a dead link handed straight to Google.
const sitemapPath = join(DIST, 'sitemap.xml');
if (!existsSync(sitemapPath)) {
  fail('sitemap.xml', 'is missing — robots.txt points at it, so crawlers get a 404');
} else {
  const xml = readFileSync(sitemapPath, 'utf8');
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);

  if (locs.length === 0) fail('sitemap.xml', 'lists no URLs at all');

  for (const loc of locs) {
    if (!loc.startsWith('https://nevarroapp.com')) {
      fail('sitemap.xml', `lists a non-production URL: ${loc}`);
      continue;
    }
    const path = loc.slice('https://nevarroapp.com'.length) || '/';
    const expected = path === '/' ? 'index.html' : `${path.replace(/^\//, '')}.html`;
    if (!htmlFiles.includes(expected)) {
      fail('sitemap.xml', `lists ${loc} but dist/${expected} was never emitted — a dead link`);
    }
  }

  // The shell and the 404 must never be advertised. The 404 claims no canonical
  // precisely so it is not treated as a page; listing it would undo that.
  for (const forbidden of [SHELL, NOT_FOUND]) {
    const asPath = `https://nevarroapp.com/${forbidden.replace(/\.html$/, '')}`;
    if (locs.includes(asPath)) fail('sitemap.xml', `advertises ${forbidden}, which is not a page`);
  }
  if (locs.some((l) => l.includes('/404') || l.includes('/app'))) {
    fail('sitemap.xml', 'advertises the 404 or the SPA shell');
  }

  // Every pre-rendered page except the shell and the 404 should be listed;
  // silently dropping one is how a page stops being crawled without anything
  // going red.
  const listedFiles = new Set(
    locs.map((l) => {
      const p = l.slice('https://nevarroapp.com'.length) || '/';
      return p === '/' ? 'index.html' : `${p.replace(/^\//, '')}.html`;
    }),
  );
  for (const file of pages) {
    if (file === NOT_FOUND) continue;
    const noindexed = isNoindex(readFileSync(join(DIST, file), 'utf8'));
    const listed = listedFiles.has(file);
    if (!noindexed && !listed) {
      fail(
        'sitemap.xml',
        `does not list dist/${file}, which was pre-rendered and indexable — it will not be crawled`,
      );
    }
    // The contradiction that matters more: advertising a URL in the sitemap
    // while the page itself says do not index it.
    if (noindexed && listed) {
      fail('sitemap.xml', `lists dist/${file}, which carries a noindex tag`);
    }
  }
}

if (problems.length > 0) {
  console.error(`\nPre-rendered output is not usable:\n${problems.join('\n')}\n`);
  process.exit(1);
}
const noindexCount = pages.filter((f) => isNoindex(readFileSync(join(DIST, f), 'utf8'))).length;
console.log(
  `Pre-rendered output OK: ${pages.length} pages ` +
    `(${pages.length - noindexCount} indexable, ${noindexCount} noindex), shell intact.`,
);
// Listing 270 titles is noise in a CI log. Show the hand-written pages, which
// are the ones a human changes, and count the generated directory.
for (const file of pages.filter((f) => !f.includes('/'))) {
  console.log(
    `  ${file.padEnd(16)} <title>${titleOf(readFileSync(join(DIST, file), 'utf8'))}</title>`,
  );
}
console.log(`  + ${pages.filter((f) => f.includes('/')).length} directory pages`);
