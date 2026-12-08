/**
 * Pre-render the public routes into real HTML.
 *
 * Runs from the `build` npm script, after `vite build` (the client bundle, into
 * `dist`) and `vite build --ssr` (this entry, into `dist-ssr`). It is NOT a Vite
 * plugin, and that is deliberate in three ways:
 *
 *  1. A plugin owns `index.html` generation. `apps/web/index.html` contains two
 *     inline scripts whose SHA-256 hashes are hardcoded in the Caddyfile's
 *     `script-src`, and `tests/csp-inline-hashes.test.ts` checks those hashes
 *     against the SOURCE template — so a plugin that reindented the head while
 *     emitting would keep the test green and have the browser silently refuse
 *     the anti-FOUC script in production. This script never reparses or
 *     reserialises: every edit is an anchored replacement on a `<meta>`,
 *     `<title>` or `<div id="root">` token, so the two inline scripts survive
 *     byte-for-byte. It then re-derives their hashes from the OUTPUT and checks
 *     them against the Caddyfile anyway (see `verifyCspHashes`).
 *  2. CI runs a second, throwaway `vite build --outDir dist-secrets-check` by
 *     invoking the Vite binary directly. A `closeBundle` hook would fire for
 *     that build too, doubling its cost and giving it new ways to fail for
 *     reasons unrelated to what it checks. An npm-script step simply does not
 *     run there.
 *  3. It is a two-line revert.
 *
 * NOTHING IS WRITTEN UNTIL EVERY ROUTE HAS RENDERED AND PASSED. The tempting
 * recovery — "if /pricing fails, copy the shell so the SPA still works" —
 * produces a green build serving 200 with an empty root and a default title.
 * That is a gate that cannot fail. There is no fallback path here: either every
 * route pre-renders or the artefact does not exist.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(WEB_ROOT, 'dist');
const SSR_ENTRY = join(WEB_ROOT, 'dist-ssr', 'entry-prerender.js');

/** A real public page is tens of KB. A `LoadingState` is a few hundred bytes. */
const MIN_HTML_BYTES = 2000;

/** The stable signature of `LoadingState` — i.e. of an unresolved auth shim. */
const LOADING_MARKER = 'data-testid="loading-state"';

/** `PageBoundary`'s fallback copy, caught whether or not the boundary rethrows. */
const BOUNDARY_MARKER = 'stopped working';

const failures = [];
const fail = (route, message) => failures.push(`  ${route}: ${message}`);

function escapeHtml(value) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Rewrite one `<meta>`'s content in place, keeping attribute order untouched. */
function setMeta(html, attr, key, value) {
  const pattern = new RegExp(`(<meta\\s+${attr}="${key}"\\s+content=")[^"]*(")`);
  if (!pattern.test(html)) return null;
  return html.replace(pattern, `$1${escapeHtml(value)}$2`);
}

/**
 * Re-derive the hash of every inline script in the EMITTED html and check it
 * against the Caddyfile's `script-src`. `tests/csp-inline-hashes.test.ts`
 * guards the source template; this guards the output, which is the gap that
 * disqualified doing any of this with an SSG plugin. The Caddyfile is inside
 * the Docker build context (`COPY apps/web apps/web`), so this also runs during
 * the image build.
 */
function verifyCspHashes(route, html, declared) {
  // Executable inline scripts only. `<script type="application/ld+json">` is a
  // DATA BLOCK, not a script: the browser never executes it, so `script-src`
  // does not govern it and there is no hash to add.
  //
  // Verified rather than assumed, because getting this wrong in either
  // direction is silent. Served under the exact production policy in headless
  // Chromium: a page with only an ld+json block reported ZERO CSP violations;
  // a page with only an unhashed executable inline script reported one
  // (script-src-elem) and did not run; a page with both reported exactly one.
  // The positive control is what makes the zero meaningful — without it, "no
  // violations" is equally consistent with the policy never being applied.
  //
  // Without this exclusion the build fails the moment any page emits JSON-LD,
  // which is a loud failure rather than a dangerous one — but "add a hash for
  // the JSON-LD" would have been the wrong fix, and this comment exists so
  // nobody reaches for it.
  const inline = [
    ...html.matchAll(
      /<script(?![^>]*\bsrc=)(?![^>]*type="application\/ld\+json")[^>]*>([\s\S]*?)<\/script>/g,
    ),
  ].map((m) => m[1]);
  for (const body of inline) {
    const hash = createHash('sha256').update(body, 'utf8').digest('base64');
    if (!declared.includes(hash)) {
      fail(
        route,
        `an inline script in the emitted HTML is not covered by a CSP hash (${hash}). ` +
          'The browser will refuse to run it, silently, in production.',
      );
    }
  }
}

const template = readFileSync(join(DIST, 'index.html'), 'utf8');
const caddyfile = readFileSync(join(WEB_ROOT, 'Caddyfile'), 'utf8');
const declaredHashes = [...caddyfile.matchAll(/'sha256-([A-Za-z0-9+/=]+)'/g)].map((m) => m[1]);

const ROOT_DIV = '<div id="root"></div>';
if (template.split(ROOT_DIV).length !== 2) {
  console.error(
    `prerender: expected exactly one \`${ROOT_DIV}\` in dist/index.html. The template ` +
      'changed shape, and every anchored replacement below assumes it.',
  );
  process.exit(1);
}
if (declaredHashes.length === 0) {
  console.error('prerender: found no CSP hashes in the Caddyfile — refusing to run blind.');
  process.exit(1);
}

const {
  renderRoute,
  ALL_PRERENDER_ROUTES,
  SITEMAP_ROUTES,
  NOT_FOUND_ROUTE,
  SHELL_FILE,
  DEFAULT_TITLE,
  DEFAULT_DESCRIPTION,
  CANONICAL_ORIGIN,
} = await import(SSR_ENTRY);

const PRERENDER_ROUTES = ALL_PRERENDER_ROUTES;

if (!PRERENDER_ROUTES?.length) {
  console.error('prerender: PRERENDER_ROUTES is empty — nothing to do, which is never intended.');
  process.exit(1);
}

const emitted = [];

// The 404 is rendered like any other page but is not a route: it deliberately
// claims no canonical, and it is the ONE page that must land on the catch-all.
const targets = [...PRERENDER_ROUTES, NOT_FOUND_ROUTE];

for (const route of targets) {
  const { path, file, meta, canonical } = route;
  const isNotFound = route === NOT_FOUND_ROUTE;

  // React reports SSR and hook violations through console.error rather than by
  // throwing, so a page can "render" while being broken. Treat any output as
  // fatal for the duration of the render.
  const realError = console.error;
  const captured = [];
  console.error = (...args) => captured.push(args.map(String).join(' '));

  let rendered;
  try {
    rendered = await renderRoute(path);
  } catch (err) {
    console.error = realError;
    fail(path, `render threw: ${err instanceof Error ? err.message : String(err)}`);
    continue;
  } finally {
    console.error = realError;
  }

  for (const message of captured) fail(path, `console.error during render: ${message}`);

  const { html, leafPath } = rendered;
  const { title, description } = meta.en;

  // The 404 must land on the catch-all; every other page must not. Checking
  // only one direction would let a renamed route silently pre-render the
  // NotFound page under a real URL's filename.
  if (!isNotFound && leafPath === '*') {
    fail(path, 'matched the catch-all route — it was renamed or removed from routes.tsx');
  }
  if (isNotFound && leafPath !== '*') {
    fail(path, `did NOT match the catch-all (got "${leafPath}") — this is not the 404 page`);
  }
  if (html.length < MIN_HTML_BYTES) {
    fail(path, `rendered only ${html.length} bytes, below the ${MIN_HTML_BYTES} floor`);
  }
  if (html.includes(LOADING_MARKER)) {
    fail(path, 'rendered a LoadingState — the auth shim never resolved, so this is a spinner');
  }
  if (html.includes(BOUNDARY_MARKER)) {
    fail(path, 'rendered the PageBoundary fallback — the page threw during render');
  }
  if (title === DEFAULT_TITLE) {
    fail(path, `title is still the default "${DEFAULT_TITLE}" — its meta never resolved`);
  }
  if (description === DEFAULT_DESCRIPTION) {
    fail(path, 'description is still the index.html default — its meta never resolved');
  }

  let out = template.replace(/<title>[\s\S]*?<\/title>/, `<title>${escapeHtml(title)}</title>`);

  /**
   * `og:url` is a SHARING identity, not an indexing signal — so it is keyed on
   * the page having one real address, not on it claiming a canonical.
   *
   * This used to be `...(canonical ? [...] : [])`, so all 533 noindex pages
   * kept index.html's site-level default and every one of them told Slack,
   * LinkedIn and iMessage it was the home page. Paste a link to a stub
   * publication and the unfurl showed the Nevarro landing page instead — 519
   * publication pages and 14 category pages, all sharing one identity.
   *
   * The 404 is the exception and keeps the default: it renders for arbitrary
   * URLs, so no single address is the right one to claim.
   */
  const ogUrl = canonical ?? (isNotFound ? null : `${CANONICAL_ORIGIN}${path}`);

  for (const [attr, key, value] of [
    ['name', 'description', description],
    ['property', 'og:title', title],
    ['property', 'og:description', description],
    ...(ogUrl ? [['property', 'og:url', ogUrl]] : []),
  ]) {
    const next = setMeta(out, attr, key, value);
    if (next === null) {
      fail(path, `no <meta ${attr}="${key}"> in dist/index.html to rewrite`);
      continue;
    }
    out = next;
  }

  if (canonical) {
    // Inserted rather than rewritten: index.html deliberately ships NO static
    // canonical, because Caddy served that same file for every route and a
    // hardcoded one would have told non-rendering crawlers that /pricing and
    // friends all canonicalise to the home page. Per-route files remove that
    // reason, one file at a time.
    out = out.replace(
      '<title>',
      `<link rel="canonical" href="${escapeHtml(canonical)}" />\n    <title>`,
    );
    const count = (out.match(/rel="canonical"/g) ?? []).length;
    if (count !== 1) fail(path, `expected exactly one canonical link, wrote ${count}`);
  }

  if (!canonical && /rel="canonical"/.test(out)) {
    fail(path, 'claims a canonical but must not — it renders for arbitrary URLs');
  }

  // `noindex` goes in the SERVED bytes, not in robots.txt. A Disallow tells a
  // crawler not to fetch the page, which also stops it ever seeing the noindex
  // — so a page that is both disallowed and noindexed can still be indexed from
  // an external link, with no snippet. The meta tag is the one that works, and
  // it only works if the crawler is allowed to read it.
  if (route.noindex) {
    out = out.replace('<title>', '<meta name="robots" content="noindex, follow" />\n    <title>');
    if (!/content="noindex/.test(out)) fail(path, 'noindex requested but the tag was not written');
  } else if (/content="noindex/.test(out)) {
    fail(path, 'carries a noindex tag it did not ask for');
  }

  // Every page must own its `og:url`, or it is advertising a different page.
  //
  // The failure this catches is silent and looks fine in every other check:
  // the tag is present, well-formed and absolute, it just names the wrong
  // document. Only comparing it against THIS route's address finds it.
  if (ogUrl) {
    const written = /<meta\s+property="og:url"\s+content="([^"]*)"/.exec(out)?.[1];
    if (written !== ogUrl) {
      fail(path, `og:url is "${written}" but this page is ${ogUrl}`);
    }
  }

  // JSON-LD into <head>, before </head>, one block per type. Separate blocks
  // rather than one @graph: a malformed node in a graph invalidates its
  // neighbours, and these are generated independently.
  if (route.jsonLd?.length) {
    const blocks = route.jsonLd
      .map(
        (node) =>
          `    <script type="application/ld+json">${JSON.stringify(node)
            // `</script>` inside a JSON string would close the block early.
            // The only realistic source is publisher-supplied copy, which is
            // exactly the input not to trust.
            .replace(/</g, '\\u003c')}</script>`,
      )
      .join('\n');
    out = out.replace('</head>', `${blocks}\n  </head>`);
    if (!out.includes('application/ld+json')) {
      fail(path, 'structured data was requested but no </head> anchor was found to insert it');
    }
  }

  out = out.replace(ROOT_DIV, `<div id="root">${html}</div>`);
  verifyCspHashes(path, out, declaredHashes);

  emitted.push({ file, out, path, title, noindex: !!route.noindex });
}

// Two pages sharing a title is the duplicate-content problem this exists to
// remove, arriving through the back door — e.g. pre-rendering both `/` and
// `/landing`, which render the same component.
const seenTitles = new Map();
for (const { file, title } of emitted) {
  const clash = seenTitles.get(title);
  if (clash) fail(file, `has the same <title> as ${clash}: "${title}"`);
  else seenTitles.set(title, file);
}

if (failures.length > 0) {
  console.error(`\nprerender FAILED — nothing written.\n${failures.join('\n')}\n`);
  process.exit(1);
}

/**
 * The sitemap, generated from the same table the pages were rendered from —
 * so "in the sitemap" and "actually served as a page" cannot disagree.
 *
 * `public/sitemap.xml` was hand-written and listed seven URLs. Its own comment
 * said the set "matches the pages that claim a canonical URL via usePageMeta()"
 * and nothing enforced that; adding a public page meant remembering to edit an
 * XML file in a different directory. A sitemap entry that 404s is worse than no
 * sitemap: it is a list of dead links handed straight to Google.
 *
 * Deliberately omits `<changefreq>` and `<priority>`. Google has said publicly
 * that it ignores both, and the values that were there made claims nobody
 * checked — the home page was declared `weekly` and had not changed in three
 * weeks. A field that is ignored and wrong is worse than an absent one.
 *
 * The 404 is absent for the same reason it claims no canonical.
 */
function buildSitemap(routes) {
  const urls = routes
    .map(
      ({ canonical, lastmod }) =>
        `  <url>\n    <loc>${canonical}</loc>\n    <lastmod>${lastmod}</lastmod>\n  </url>`,
    )
    .join('\n');
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<!--\n' +
    '  GENERATED by apps/web/scripts/prerender.mjs from PRERENDER_ROUTES in\n' +
    '  src/lib/public-meta.ts. Do not edit: it is rewritten on every build, and\n' +
    '  every URL in it is a page this same build pre-rendered and verified.\n' +
    '-->\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    `${urls}\n` +
    '</urlset>\n'
  );
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
for (const route of SITEMAP_ROUTES) {
  if (!ISO_DATE.test(route.lastmod)) {
    fail(
      route.path,
      `lastmod "${route.lastmod}" is not YYYY-MM-DD — sitemaps.org requires W3C date`,
    );
  }
}
if (failures.length > 0) {
  console.error(`\nprerender FAILED — nothing written.\n${failures.join('\n')}\n`);
  process.exit(1);
}

// The SPA shell FIRST, and from the template read before any of this ran —
// `/` is pre-rendered over dist/index.html below, and app.html has to be the
// untouched shell. Get this order wrong and every hard refresh of an authed
// route serves the marketing hero.
writeFileSync(join(DIST, SHELL_FILE), template, 'utf8');
console.log(`  SPA shell            -> dist/${SHELL_FILE}  (empty root div)`);

for (const { file, out, path } of emitted) {
  // Directory routes nest (newsletters/ai.html, newsletter/stratechery.html),
  // so the parent has to exist. Note this makes `dist/newsletters` a real
  // directory, which is why the Caddyfile tries `{path}.html` BEFORE `{path}`:
  // the other order would let file_server see the directory first and 301
  // /newsletters to /newsletters/, forking the URL away from its own canonical.
  mkdirSync(dirname(join(DIST, file)), { recursive: true });
  writeFileSync(join(DIST, file), out, 'utf8');
  if (emitted.length <= 20) {
    console.log(`  pre-rendered ${path.padEnd(30)} -> dist/${file}`);
  }
}
// A `BADGES` loop wrote one publisher-embeddable SVG per publication to
// dist/badge/ here. Removed deliberately — see the tombstone in
// src/components/directory/DirectoryBits.tsx. Nothing should write dist/badge/.

writeFileSync(join(DIST, 'sitemap.xml'), buildSitemap(SITEMAP_ROUTES), 'utf8');
console.log(
  `  sitemap.xml          -> ${SITEMAP_ROUTES.length} URLs (of ${PRERENDER_ROUTES.length} pages; the rest are noindex)`,
);

const noindexed = emitted.filter((e) => e.noindex).length;
console.log(
  `prerender: ${emitted.length} pages written (${emitted.length - noindexed} indexable, ` +
    `${noindexed} noindex) + the shell + the sitemap.`,
);
