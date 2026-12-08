import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * WHY THIS FILE EXISTS
 * ────────────────────
 * The CSP in `apps/web/Caddyfile` allows its inline script by SHA-256 hash
 * rather than by `'unsafe-inline'` — a hash permits exactly one known script,
 * where `'unsafe-inline'` would permit any inline script including one an XSS
 * injects.
 *
 * That choice has a cost: the hash is **content-exact**. Change the inline
 * script in `index.html` by a single byte — a reindent, a reworded comment, a
 * trailing space — and the hash no longer matches, so the browser refuses to
 * run it.
 *
 * The failure is invisible in two separate ways, which is the whole reason this
 * test exists:
 *
 *   1. While the header is `-Report-Only` the browser reports the violation and
 *      runs the script anyway. Nothing breaks. The policy is simply wrong, and
 *      stays wrong, until someone flips it to enforcing.
 *   2. When it IS enforcing, the anti-FOUC theme script is the one that dies —
 *      producing a wrong-theme flash on first paint that looks like a CSS bug,
 *      nowhere near the CSP.
 *
 * So: recompute the hash from the real file and assert the Caddyfile agrees.
 * If this fails, do not delete the assertion — copy the printed hash into the
 * Caddyfile's `script-src`.
 */

const WEB_ROOT = process.cwd();

function inlineScripts(html: string): string[] {
  // Only `<script>` elements with no `src` — those are what a hash covers.
  return [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
}

function sha256Base64(body: string): string {
  return createHash('sha256').update(body, 'utf8').digest('base64');
}

describe('CSP inline-script hashes', () => {
  const html = readFileSync(join(WEB_ROOT, 'index.html'), 'utf8');
  const caddyfile = readFileSync(join(WEB_ROOT, 'Caddyfile'), 'utf8');

  const scripts = inlineScripts(html);
  const declared = [...caddyfile.matchAll(/'sha256-([A-Za-z0-9+/=]+)'/g)].map((m) => m[1]);
  // Assert against the POLICY VALUE, never the whole file — the comments around
  // it legitimately discuss `report-to` and cloudflareinsights in prose, and a
  // whole-file match would read those as configuration.
  const policy = /\n\t*Content-Security-Policy "([^"]+)"/.exec(caddyfile)?.[1] ?? '';

  it('finds the inline scripts it is meant to be pinning', () => {
    // Guard the guard. If index.html stops having inline scripts this test would
    // otherwise pass vacuously forever while the Caddyfile kept stale hashes.
    // One since PostHog moved out of index.html into src/lib/analytics.ts.
    expect(scripts.length).toBe(1);
    expect(declared.length).toBe(1);
  });

  it('every inline script in index.html is allowed by a hash in the Caddyfile', () => {
    const missing = scripts
      .map((body) => ({ hash: sha256Base64(body), first: body.trim().split('\n')[0].slice(0, 70) }))
      .filter(({ hash }) => !declared.includes(hash));

    expect(
      missing,
      'An inline script in index.html is not covered by a CSP hash. Its content ' +
        'changed, so the browser will refuse to run it once the policy is ' +
        'enforcing — and while it is Report-Only you will not notice. Copy the ' +
        "hash below into script-src in apps/web/Caddyfile as 'sha256-<hash>'.\n" +
        missing.map((m) => `  ${m.hash}  // ${m.first}`).join('\n'),
    ).toEqual([]);
  });

  it('has no stale hashes left over in the Caddyfile', () => {
    const live = new Set(scripts.map(sha256Base64));
    const stale = declared.filter((hash) => !live.has(hash));

    expect(
      stale,
      'The Caddyfile allows a script hash that no longer matches anything in ' +
        'index.html. A dead hash is not dangerous, but it is a lie about what ' +
        'the policy is for — remove it.',
    ).toEqual([]);
  });

  it('allows the PostHog asset host the snippet actually loads from', () => {
    // The hashed snippet only bootstraps; it then injects array.js (which in turn
    // pulls config.js + surveys.js) from this host. Hashing the snippet without
    // allowing the host would block everything it exists to load.
    expect(caddyfile).toContain('https://us-assets.i.posthog.com');
  });

  it('ships the policy as ENFORCING, with a collector wired', () => {
    // Promoted from Report-Only on 2026-08-31 after the violations were measured
    // to zero. The collector is not optional decoration: enforcing without one
    // means the first thing the policy breaks is invisible, which is the exact
    // failure this whole sequence was ordered to avoid.
    expect(caddyfile).toMatch(/Content-Security-Policy "default-src/);
    expect(caddyfile).not.toContain('Content-Security-Policy-Report-Only');
    expect(policy, 'the policy value must exist').not.toBe('');
    expect(policy, 'enforcing without a report-uri is a policy nobody is watching').toMatch(
      /report-uri /,
    );
    // Deliberately report-uri ONLY. Chromium suppresses report-uri whenever
    // report-to is present, and report-to delivered nothing when measured —
    // so declaring both yields a policy nobody is watching. If report-to is
    // ever added back, confirm reports still ARRIVE before removing report-uri.
    expect(
      policy,
      'report-to suppresses report-uri in Chromium — see the Caddyfile note',
    ).not.toMatch(/report-to /);
  });

  it('does not allow the Cloudflare Insights beacon', () => {
    // It was injected by the proxy, not by this repo, and it was collecting
    // `/s/<token>` share paths. Web Analytics is being switched off rather than
    // allowlisted — if the beacon reappears, the policy blocks it and the
    // collector reports it.
    expect(policy).not.toContain('cloudflareinsights.com');
  });
});
