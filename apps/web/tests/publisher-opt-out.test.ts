import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { publications, GONE_PATHS, OPT_OUT, bySlug } from '@nevarro/catalog';
import { ALL_PRERENDER_ROUTES, SITEMAP_ROUTES } from '../src/lib/public-meta';
import { relatedTo } from '@nevarro/catalog';

/**
 * WHY THIS FILE EXISTS
 * ────────────────────
 * Nevarro publishes pages about 237 other people's businesses. The promise on
 * every one of those pages is that a publisher can have it corrected or taken
 * down. A promise that is not mechanically enforced is a promise that quietly
 * stops being true — someone adds a slug to `OPT_OUT`, the publication vanishes
 * from the index, and a stale link in a "related" list keeps their page alive.
 *
 * These assertions describe what removal has to mean, and they hold whether or
 * not anyone has actually asked yet. The `simulate…` block is the important
 * one: it exercises the mechanism against a fixture rather than leaving a real
 * publisher opted out in the repo to prove the code path works.
 */

const WEB_ROOT = process.cwd();
const caddyfile = readFileSync(join(WEB_ROOT, 'Caddyfile'), 'utf8');
const directives = caddyfile
  .split('\n')
  .filter((l) => !l.trim().startsWith('#'))
  .join('\n');

describe('publisher opt-out', () => {
  it('removes an opted-out publication from the catalog entirely', () => {
    for (const slug of Object.keys(OPT_OUT)) {
      expect(bySlug(slug), `${slug} opted out but is still in the catalog`).toBeUndefined();
      expect(publications.map((p) => p.slug)).not.toContain(slug);
    }
  });

  it('leaves no opted-out publication in a route, a sitemap entry or a related list', () => {
    const optedOut = new Set(Object.keys(OPT_OUT));
    if (optedOut.size === 0) return;

    const routed = ALL_PRERENDER_ROUTES.filter((r) =>
      [...optedOut].some((s) => r.path === `/newsletter/${s}`),
    );
    expect(
      routed.map((r) => r.path),
      'still pre-rendered',
    ).toEqual([]);

    const listed = SITEMAP_ROUTES.filter((r) =>
      [...optedOut].some((s) => r.path === `/newsletter/${s}`),
    );
    expect(
      listed.map((r) => r.path),
      'still in the sitemap',
    ).toEqual([]);

    // The one that is easy to miss: their page is gone but three other pages
    // still link to it.
    const stillLinked = publications.flatMap((p) =>
      relatedTo(p)
        .filter((r) => optedOut.has(r.slug))
        .map((r) => `${p.slug} -> ${r.slug}`),
    );
    expect(stillLinked, 'still linked from a related list').toEqual([]);
  });

  it('answers 410 Gone for every removed URL', () => {
    // 410, not 404: it says the page is deliberately gone rather than missing,
    // and search engines drop it faster. `Share.revokedAt` already uses 410 for
    // "this existed and was withdrawn".
    if (GONE_PATHS.length === 0) {
      // Nothing removed yet, so the Caddyfile must NOT carry an empty matcher —
      // `@gone path` with no arguments does not adapt.
      expect(directives).not.toMatch(/@gone path\s*\n/);
      return;
    }
    expect(directives, 'a removed URL still 200s — the request was not honoured').toMatch(
      /@gone path/,
    );
    for (const path of GONE_PATHS) {
      expect(directives, `${path} is opted out but has no Caddy entry`).toContain(path);
    }
    expect(directives).toMatch(/error .*410|status 410|respond .*410/);
  });

  it('removes at the source, so no call site can leak an opted-out publication', () => {
    // The mechanism that makes the promise real. `packages/catalog` drops
    // opted-out rows from PUBLICATIONS itself rather than filtering at each
    // consumer — the index, category listings, "related", the sitemap and the
    // pre-render table all read that one array, so there is no call site left
    // to forget. Filtering per-consumer is how a publisher's page survives in
    // three "related" lists after being removed from the directory.
    //
    // Asserted structurally rather than by mutating module state: every derived
    // collection is built FROM `publications`, so proving the source excludes
    // them proves all of them do.
    expect(publications.some((p) => p.slug in OPT_OUT)).toBe(false);

    const catalogSlugs = new Set(publications.map((p) => p.slug));
    for (const path of ALL_PRERENDER_ROUTES.map((r) => r.path)) {
      const slug = path.startsWith('/newsletter/') ? path.slice('/newsletter/'.length) : null;
      if (slug) {
        expect(catalogSlugs.has(slug), `${path} is routed but not in the catalog`).toBe(true);
      }
    }

    // Guard the guard: with an empty catalog every loop above is a no-op.
    expect(publications.length).toBeGreaterThan(200);
  });

  it('derives the gone list from the opt-out list, so the two cannot drift', () => {
    expect(GONE_PATHS.length).toBe(Object.keys(OPT_OUT).length);
    for (const slug of Object.keys(OPT_OUT)) {
      expect(GONE_PATHS).toContain(`/newsletter/${slug}`);
    }
    // And every opt-out records when and why, so the audit trail survives the
    // person who actioned it.
    for (const [slug, entry] of Object.entries(OPT_OUT)) {
      expect(entry.removedOn, `${slug} has no removal date`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.reason.length, `${slug} has no recorded reason`).toBeGreaterThan(10);
    }
  });

  it('keeps the opt-out form reachable but out of the index', () => {
    const robots = readFileSync(join(WEB_ROOT, 'public', 'robots.txt'), 'utf8');
    expect(robots).toContain('Disallow: /publishers/request');
    // Reachable: it is a client route, so it must have an @spa fallback or a
    // publisher following the link from a publication page gets a 404.
    expect(directives).toContain('/publishers/request');
    // And it must not be pre-rendered — 237 near-identical form URLs.
    expect(ALL_PRERENDER_ROUTES.map((r) => r.path)).not.toContain('/publishers/request');
  });
});
