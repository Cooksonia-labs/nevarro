import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { routes } from '../src/routes';
import { PRERENDERED_PATHS } from '../src/lib/public-meta';

/**
 * WHY THIS FILE EXISTS
 * ────────────────────
 * "Public and indexable" used to be asserted in three places that could not see
 * each other: a `usePageMeta(META, path)` call inside each page, a hand-written
 * `public/sitemap.xml`, and a hand-written `public/robots.txt`. The sitemap is
 * now generated from `PRERENDER_ROUTES`, and the Caddyfile is pinned to
 * `routes.tsx`. This closes the last one.
 *
 * The failure it catches is quiet and slow: someone adds an authenticated route
 * — `/billing`, say — and forgets robots.txt. Nothing breaks. The page renders
 * an auth skeleton to a crawler, gets indexed as a thin duplicate of every other
 * auth skeleton, and the first anyone hears of it is a coverage report weeks
 * later.
 */

const WEB_ROOT = process.cwd();
const robots = readFileSync(join(WEB_ROOT, 'public', 'robots.txt'), 'utf8');

/** Directives only. A `Disallow:` inside a comment is prose, not a rule. */
const directives = robots
  .split('\n')
  .filter((line) => !line.trim().startsWith('#') && line.trim() !== '');

const disallowed = directives
  .filter((l) => l.toLowerCase().startsWith('disallow:'))
  .map((l) => l.slice('disallow:'.length).trim());

/** robots.txt matches by PREFIX, so `/stats` also covers `/stats/advanced`. */
const isDisallowed = (path: string) => disallowed.some((rule) => path.startsWith(rule));

/**
 * Routes a crawler may legitimately reach. Everything else in the router is
 * either behind auth, token-scoped, dev-only, or a deliberate non-page.
 */
const CRAWLABLE = new Set<string>([...PRERENDERED_PATHS]);

/**
 * A parameterised route is crawlable when its concrete instances are
 * pre-rendered. `/newsletter/:slug` is 237 real pages; requiring a Disallow for
 * it would delist the whole directory.
 */
function isCrawlableRoute(routePath: string): boolean {
  if (CRAWLABLE.has(routePath)) return true;
  if (!routePath.includes(':')) return false;
  const pattern = new RegExp(`^${routePath.replace(/:[^/]+/g, '[^/]+')}$`);
  return [...CRAWLABLE].some((p) => pattern.test(p));
}

describe('robots.txt', () => {
  it('finds the rules it is meant to be checking', () => {
    // Guard the guard. A renamed file or a comment-only robots.txt would make
    // every assertion below pass while allowing everything.
    expect(disallowed.length, 'robots.txt should carry real Disallow rules').toBeGreaterThan(10);
    expect(directives.some((l) => l.toLowerCase() === 'user-agent: *')).toBe(true);
    expect(directives.some((l) => l.toLowerCase().startsWith('allow: /'))).toBe(true);
  });

  it('disallows every route that is not pre-rendered', () => {
    const exposed = routes
      .map((r) => r.path)
      .filter((p): p is string => typeof p === 'string')
      .filter((p) => p !== '*' && !isCrawlableRoute(p))
      // A path parameter is not a literal a crawler would request; the rule that
      // matters is the prefix, which `isDisallowed` already checks.
      .map((p) => p.replace(/\/:[^/]+/g, '/'))
      .filter((p) => !isDisallowed(p));

    expect(
      exposed,
      'These routes exist in src/routes.tsx, are NOT pre-rendered, and are not ' +
        'covered by a Disallow in public/robots.txt. A crawler that reaches them ' +
        'gets the empty SPA shell — a thin page titled "Nevarro", duplicated once ' +
        'per route.\n' +
        exposed.map((p) => `  ${p}`).join('\n'),
    ).toEqual([]);
  });

  it('does not disallow anything it pre-renders', () => {
    // The opposite mistake, and a worse one: a Disallow on a real page removes
    // it from search entirely, and the sitemap would still be advertising it.
    const blocked = [...CRAWLABLE].filter((p) => p !== '/' && isDisallowed(p));

    expect(
      blocked,
      'These routes are pre-rendered and listed in the sitemap, but robots.txt ' +
        'tells crawlers not to fetch them.\n' +
        blocked.map((p) => `  ${p}`).join('\n'),
    ).toEqual([]);
  });

  it('points at the sitemap', () => {
    expect(directives.some((l) => l === 'Sitemap: https://nevarroapp.com/sitemap.xml')).toBe(true);
  });
});
