import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { routes } from '../src/routes';
import { PRERENDERED_PATHS } from '../src/lib/public-meta';

/**
 * WHY THIS FILE EXISTS
 * ────────────────────
 * `apps/web/Caddyfile` used to end `try_files {path} /index.html`, which served
 * the SPA shell at HTTP 200 for every path that was not a file on disk. That is
 * the standard SPA recipe and it has one bad consequence: a URL that does not
 * exist is indistinguishable from one that does. `/prcing` was a 200. So was
 * every truncated share link and every crawler's guess, each one an indexable
 * duplicate of the home page.
 *
 * The fix splits those two cases: the routes the client router owns are listed
 * explicitly in an `@spa` matcher, and everything else falls through to a real
 * 404. That trades one silent failure for another, which is what this test is
 * for — the new failure is that a route exists in `routes.tsx` and is missing
 * from the Caddyfile, so it 404s on hard refresh, deep link or pasted URL while
 * working perfectly in dev and in every client-side navigation.
 *
 * That failure is worst exactly where it is least visible. `/s/<token>` is the
 * one URL shape strangers paste, and `/reset-password` carries a single-use
 * token — a 404 on either is unrecoverable for the person holding the link, and
 * neither is a route anyone on the team types by hand.
 *
 * So: read the real route table and the real Caddyfile, and assert they agree.
 */

const WEB_ROOT = process.cwd();

/** Router paths that must NOT get a fallback, with the reason. */
const NOT_ROUTED = {
  /** The catch-all itself. It is what a 404 renders, not something to serve. */
  splat: (path: string) => path === '*',
  /**
   * Fixture routes are registered behind `import.meta.env.DEV`, which is TRUE
   * under vitest and FALSE in the production bundle — so they are present in
   * this array and absent from the deployed app. Serving them would be serving
   * an internal brand gallery to the public.
   */
  devOnly: (path: string) => path.startsWith('/dev/'),
};

/**
 * Caddy's `path` matcher: an exact match, or a prefix match when the token ends
 * in `*`. Mirrored here rather than imported because the point is to model what
 * Caddy will do, independently of what we meant.
 */
function tokenMatches(token: string, path: string): boolean {
  return token.endsWith('*') ? path.startsWith(token.slice(0, -1)) : token === path;
}

/** `/issue/:id` is served as `/issue/<anything>`, so compare in that space. */
function toServedPath(routePath: string): string {
  return routePath.replace(/:[^/]+/g, '*');
}

/**
 * A parameterised route can be covered by FILES rather than by a fallback.
 *
 * `/newsletter/:slug` has no @spa token and does not need one: every valid slug
 * is a pre-rendered file, and a slug that is not in the catalog SHOULD 404 —
 * that is the whole point of not having a blanket fallback. So the route counts
 * as served if at least one pre-rendered path matches its shape.
 *
 * Requiring at least one match rather than assuming is deliberate: if the
 * directory ever generated zero pages, this would stop reporting the route as
 * covered instead of quietly passing over 237 URLs that no longer exist.
 */
function servedByPrerenderedFiles(routePath: string): boolean {
  if (!routePath.includes(':')) return PRERENDERED_PATHS.includes(routePath);
  const pattern = new RegExp(`^${routePath.replace(/:[^/]+/g, '[^/]+')}$`);
  return PRERENDERED_PATHS.some((p) => pattern.test(p));
}

describe('Caddy SPA fallback covers every client route', () => {
  const caddyfile = readFileSync(join(WEB_ROOT, 'Caddyfile'), 'utf8');
  /**
   * Assert against DIRECTIVES, never the raw file. The comments in the Caddyfile
   * legitimately quote the config they replaced — including the exact
   * `try_files {path} /index.html` line this test forbids — so a whole-file
   * match reads prose as configuration. It cuts both ways: a comment mentioning
   * `status 404` would satisfy the positive checks just as happily, leaving a
   * green test over a policy that was never written.
   */
  const directives = caddyfile
    .split('\n')
    .filter((line) => !line.trim().startsWith('#'))
    .join('\n');

  const spaTokens = (/\n\t*@spa path ([^\n]+)/.exec(directives)?.[1] ?? '').trim().split(/\s+/);

  const routePaths = routes
    .map((r) => r.path)
    .filter((p): p is string => typeof p === 'string')
    .filter((p) => !NOT_ROUTED.splat(p) && !NOT_ROUTED.devOnly(p));

  it('finds the route table and the matcher it is meant to be pinning', () => {
    // Guard the guard. If either side silently became empty — a renamed matcher,
    // a refactor that stops exporting `routes` — every assertion below would
    // pass vacuously while the Caddyfile drifted.
    expect(routes.length, 'the real route table should be substantial').toBeGreaterThan(20);
    expect(spaTokens.length, 'the @spa matcher should be substantial').toBeGreaterThan(10);
    expect(routePaths, 'the catch-all must be excluded, not counted').not.toContain('*');
  });

  it('every client route is either pre-rendered or has a fallback', () => {
    const orphans = routePaths.filter(
      (path) =>
        !servedByPrerenderedFiles(path) &&
        !spaTokens.some((token) => tokenMatches(token, toServedPath(path))),
    );

    expect(
      orphans,
      'These routes exist in src/routes.tsx but are neither pre-rendered nor matched ' +
        'by an @spa token in apps/web/Caddyfile, so a hard refresh or a pasted link ' +
        'will 404 on a page that works fine in dev. Add each to the @spa path list.\n' +
        orphans.map((p) => `  ${p}`).join('\n'),
    ).toEqual([]);
  });

  it('never lists a pre-rendered route in @spa as well', () => {
    // @spa is matched first, so a route in both sets is served the SPA shell and
    // its pre-rendered file is never reached — a green build shipping a dead
    // artefact, with every other assertion here still passing. The two sets have
    // to be disjoint, not merely both present.
    const shadowed = PRERENDERED_PATHS.filter((path) =>
      spaTokens.some((token) => tokenMatches(token, path)),
    );

    expect(
      shadowed,
      'These routes are pre-rendered AND matched by @spa. @spa wins, so the ' +
        'pre-rendered file is dead weight nobody is served. Remove them from the ' +
        '@spa path list.\n' +
        shadowed.map((p) => `  ${p}`).join('\n'),
    ).toEqual([]);
  });

  it('serves pre-rendered files by extension', () => {
    // Without `{path}.html` the pre-rendered file exists in dist and is
    // unreachable: /pricing is not a file, so it falls straight through to the
    // 404 branch. The build would be green and the route would be gone.
    expect(
      directives,
      'try_files must try {path}.html or no pre-rendered page is reachable',
    ).toMatch(/try_files \{path\}\.html \{path\}/);

    // Order matters: the directory pages nest, so dist/newsletters is a real
    // directory. `{path}` first would match it and file_server would 301
    // /newsletters to /newsletters/, forking the page from its own canonical.
    expect(
      directives,
      '{path} before {path}.html makes /newsletters 301 to /newsletters/',
    ).not.toMatch(/try_files \{path\} \{path\}\.html/);
  });

  it('has no stale tokens left over in the Caddyfile', () => {
    const stale = spaTokens.filter(
      (token) => !routePaths.some((path) => tokenMatches(token, toServedPath(path))),
    );

    expect(
      stale,
      'The @spa matcher lists a path that no longer corresponds to any route. ' +
        'A dead token is not dangerous, but it is a lie about what the app serves ' +
        '— and it keeps a deleted route reachable as the shell. Remove it.\n' +
        stale.map((t) => `  ${t}`).join('\n'),
    ).toEqual([]);
  });

  it('only wildcards a segment that is genuinely dynamic', () => {
    // `/settings/*` is the natural way to write "the settings routes" and it is
    // a 200 for /settings/nonsense — the exact bug this file exists to prevent,
    // reintroduced one convenience at a time. Caught by the container oracle,
    // pinned here so it cannot come back: a `*` token is a promise that the
    // segment takes a parameter, so require a route that actually has one.
    const served = routePaths.map(toServedPath);
    const overBroad = spaTokens.filter((token) => token.endsWith('*') && !served.includes(token));

    expect(
      overBroad,
      'These @spa tokens wildcard a path whose children are a finite, known ' +
        'list, so every misspelling under them is served as a 200. List the ' +
        'real children instead.\n' +
        overBroad.map((t) => `  ${t}`).join('\n'),
    ).toEqual([]);
  });

  it('still answers unknown paths with a real 404 status', () => {
    // The whole point of the change. `rewrite` without `status 404` serves the
    // NotFound page at HTTP 200, which looks correct to a human and is wrong to
    // every crawler and uptime check — the failure mode this replaced.
    expect(directives, 'the unknown-path matcher must exist').toMatch(/@missing not file/);
    expect(
      directives,
      'file_server must override the status, or the 404 page ships as a 200',
    ).toMatch(/status 404/);
  });

  it('serves the 404 from inside the chain that sets the security headers', () => {
    // `handle_errors` is the obvious way to write a 404 and it is the wrong one
    // here: it runs in a separate chain that the top-level `header` block does
    // not reach. Measured, not reasoned — `curl -sI /nope` against the built
    // image came back with no Content-Security-Policy, no HSTS, no
    // X-Frame-Options and an advertised `Server: Caddy`, on a response that
    // still boots the whole SPA. An unknown path is the one URL an attacker
    // fully controls, so it is the last place to drop the CSP.
    expect(
      directives,
      'handle_errors bypasses the header block — keep the 404 in the main chain',
    ).not.toMatch(/handle_errors/);
  });

  it('does not restore the blanket SPA fallback', () => {
    // `try_files {path} /index.html` is the one-line "simplification" that
    // silently undoes all of the above: every unknown path becomes a 200 again
    // and the tests above keep passing, because the @spa matcher would still be
    // there and still be correct. It just would not be doing anything.
    expect(
      directives,
      'a blanket try_files fallback makes every unknown path a 200 again',
    ).not.toMatch(/try_files \{path\} \/index\.html/);
  });
});
