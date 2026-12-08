import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * WHY THIS FILE EXISTS
 * ────────────────────
 * `www.nevarroapp.com` returned a raw Railway JSON 404 for months while
 * `CLAUDE.md` claimed it redirected. Nobody noticed because nothing checked, and
 * the page it should have served is the one people reach by typing the domain
 * from memory or following an old link written in the `www` form.
 *
 * Three things have to hold at once, and each of them has failed somewhere in
 * this file's history:
 *
 *   IT MUST NOT BE NESTED INSIDE A `handle`. Those are mutually exclusive and
 *   scoped to their own matcher. Measured against a real Caddy: with the rule
 *   inside `handle @spa`, `www/inbox` redirected but `www/pricing` returned 200
 *   and SERVED THE APP — a second live origin for most of the site.
 *
 *   (Position in the file is NOT one of the three. I assumed it was and wrote a
 *   test for it; the measurement said otherwise — Caddy sorts by its built-in
 *   directive order, `redir` ahead of `handle`, so moving the rule to the end of
 *   the block still 301s. The assertion was replaced with the nesting one, which
 *   is the constraint that actually holds.)
 *
 *   IT MUST CARRY `{uri}`. A redirect to the bare apex loses the path, and
 *   `scripts/verify-live.sh` §6 only probes `/` — so every deep link would break
 *   while the live check went green.
 *
 *   IT MUST BE 301, NOT 302. The apex is canonical permanently; a temporary
 *   redirect does not consolidate ranking signals.
 *
 * The functional proof is a real Caddy in Docker (see the PR): every `www` shape
 * 301s with path and query intact, and the apex is untouched. This file is the
 * cheap always-on guard against the rule being moved, softened or deleted.
 */

const CADDYFILE = readFileSync(join(process.cwd(), 'Caddyfile'), 'utf8');

/** Strip comments, so the rule cannot be satisfied by its own explanation. */
const directives = CADDYFILE.split('\n')
  .filter((line) => !line.trim().startsWith('#'))
  .join('\n');

describe('www redirects to the apex', () => {
  it('matches on the www host and redirects permanently to the apex', () => {
    expect(directives, 'no @www host matcher').toMatch(/@www\s+host\s+www\.nevarroapp\.com/);
    expect(directives, 'no redirect for @www').toMatch(/redir\s+@www\s+https:\/\/nevarroapp\.com/);
  });

  it('preserves the path and query rather than dumping everyone on the apex root', () => {
    // `{uri}` is path + query. Without it a deep link becomes the home page and
    // verify-live.sh §6 — which only probes `/` — still passes.
    const redirect = /redir\s+@www\s+(\S+)\s+(\d{3})/.exec(directives);
    expect(redirect, 'the @www redirect is missing or malformed').not.toBeNull();
    expect(redirect![1], 'the redirect target drops the path').toBe('https://nevarroapp.com{uri}');
    expect(redirect![2], '301 — the apex is canonical permanently, not temporarily').toBe('301');
  });

  it('is not nested inside a handle block, which would scope it to one matcher', () => {
    // The failure this catches was measured, not reasoned about: with the rule
    // inside `handle @spa`, `www/inbox` redirected while `www/pricing` returned
    // 200 and served the app — a second live origin for most of the site.
    //
    // Checked by brace depth. The rule must sit at depth 1: inside the site
    // block, outside every `handle`.
    const lines = directives.split('\n');
    let depth = 0;
    let depthAtRule: number | null = null;
    for (const line of lines) {
      if (/redir\s+@www/.test(line)) depthAtRule = depth;
      depth += (line.match(/\{/g) ?? []).length;
      depth -= (line.match(/\}/g) ?? []).length;
    }
    expect(depthAtRule, 'no `redir @www` line found at all').not.toBeNull();
    expect(
      depthAtRule,
      "the www redirect is nested inside a handle block — it will only fire for that handle's paths",
    ).toBe(1);
  });

  it('does not redirect the apex to itself', () => {
    // A matcher on the apex rather than on www is an infinite redirect, and it
    // would take the whole site down rather than fail quietly.
    expect(directives).not.toMatch(/@www\s+host\s+nevarroapp\.com\s*$/m);
  });
});
