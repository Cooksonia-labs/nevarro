import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { sanitizeEmailHtml } from '../src/services/email/content-sanitizer.js';

/**
 * WHY THIS FILE EXISTS
 * ────────────────────
 * `content-sanitizer.js` runs DOMPurify over publisher HTML arriving on the
 * **inbound email path** — content authored by anyone who can send mail to a
 * user's alias, with no credentials. It is the more exposed of the app's two
 * sanitizers (the other is the reader's, guarded by the twin of this file at
 * `apps/web/tests/sanitizer-invariants.test.ts`).
 *
 * Several open DOMPurify advisories are unreachable for us **only** because of
 * how we call it, not because of the version we run:
 *
 *   GHSA-55q2-fjhq-7xh7  needs IN_PLACE + a hook that detaches an element
 *   GHSA-cmwh-pvxp-8882  needs setConfig() + an uponSanitizeAttribute hook
 *   GHSA-c2j3-45gr-mqc4  needs CUSTOM_ELEMENT_HANDLING + afterSanitizeElements
 *   GHSA-vxr8-fq34-vvx9  needs clearConfig() + RETURN_TRUSTED_TYPE
 *   GHSA-gvmj-g25r-r7wr  needs SAFE_FOR_TEMPLATES
 *
 * Until this file existed, nothing failed if someone added a hook — so the
 * property keeping five advisories unreachable survived on style alone. Same
 * class as the sealed-box tests: an invariant that must survive a refactor by
 * someone who has never heard of it.
 *
 * `isomorphic-dompurify` exports a **module-level singleton**, so a hook added
 * anywhere in apps/api changes this sanitizer. That is why the scan covers
 * every file importing DOMPurify, not just the sanitizer itself.
 *
 * If this fails: do not delete it and do not loosen it. Re-read the advisories
 * and decide deliberately.
 */

const API_SRC = fileURLToPath(new URL('../src', import.meta.url));

const FORBIDDEN_DOMPURIFY_APIS = [
  'addHook',
  'setConfig',
  'clearConfig',
  'removeHook',
  'IN_PLACE',
  'CUSTOM_ELEMENT_HANDLING',
  'RETURN_TRUSTED_TYPE',
  'SAFE_FOR_TEMPLATES',
];

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return walk(full);
    return /\.(ts|js)$/.test(entry.name) ? [full] : [];
  });
}

function filesImportingDomPurify(root) {
  return walk(root)
    .map((path) => ({ path, source: readFileSync(path, 'utf8') }))
    .filter(({ source }) => /from\s+['"](isomorphic-)?dompurify['"]/.test(source));
}

describe('inbound sanitizer invariants', () => {
  // `isomorphic-dompurify` exports a lazy proxy whose `sanitize` cannot be
  // spied on, so the config is pinned from the source of the call site. That
  // is arguably the better assertion anyway: it pins the config as *written*,
  // which is what a future editor changes.
  it('passes exactly the expected config to DOMPurify.sanitize', () => {
    const source = readFileSync(join(API_SRC, 'services/email/content-sanitizer.js'), 'utf8');
    const call = source.slice(source.indexOf('DOMPurify.sanitize('));
    const config = call.slice(0, call.indexOf('\n  });'));
    // Strip comments — this call site carries a long explanatory block comment.
    const bare = config.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

    const options = [...bare.matchAll(/\b([A-Z][A-Z_]+)\s*:/g)].map((m) => m[1]).sort();
    // Pinned deliberately — this governs what publisher markup survives into
    // storage, the reader, and the mobile WebView (which has no sanitizer of
    // its own, so this is its only defence).
    expect(options).toEqual(['FORBID_ATTR', 'FORBID_TAGS', 'USE_PROFILES']);

    expect(bare).toContain('USE_PROFILES: { html: true }');
    // The media elements fetch a remote URL outside the <img src> proxy (F-10).
    expect(bare).toContain(
      "FORBID_TAGS: ['form', 'input', 'button', 'video', 'audio', 'source', 'track']",
    );
    // `style` is load-bearing: the html profile allows the ATTRIBUTE, and it
    // carries both tracking beacons (background-image) and invisible
    // full-viewport overlay anchors. See the comment in content-sanitizer.js.
    // `background` and `poster` are the same remote-load path as attributes.
    expect(bare).toContain("FORBID_ATTR: ['style', 'background', 'poster']");

    for (const option of FORBIDDEN_DOMPURIFY_APIS) {
      expect(bare, `config must not set ${option}`).not.toContain(option);
    }
  });

  it('registers no DOMPurify hooks and uses no advisory-enabling option anywhere in apps/api', () => {
    const importers = filesImportingDomPurify(API_SRC);

    // Guard the guard: at zero importers this scan proves nothing and would
    // pass forever. Today it is content-sanitizer.js + typesense/document.ts.
    expect(importers.length).toBeGreaterThanOrEqual(2);

    const offences = importers.flatMap(({ path, source }) =>
      FORBIDDEN_DOMPURIFY_APIS.filter((api) => source.includes(api)).map(
        (api) => `${path.replace(API_SRC, 'apps/api/src')} uses ${api}`,
      ),
    );

    expect(
      offences,
      'A DOMPurify hook or unsafe option was introduced. isomorphic-dompurify ' +
        'is a module-level singleton, so this changes the INBOUND EMAIL ' +
        'sanitizer for the whole API and re-opens the advisories listed at the ' +
        'top of this file on attacker-authored mail. See the header comment.',
    ).toEqual([]);
  });

  it('neutralizes the markup shapes the advisories rely on', () => {
    // These are not exploitable under the config above; they are here so a
    // config change that WOULD let them through fails loudly.
    const { sanitizedHtml: custom } = sanitizeEmailHtml(
      '<my-widget onclick="alert(1)">x</my-widget><p>after</p>',
    );
    expect(custom).not.toContain('onclick');
    expect(custom).toContain('<p>after</p>');

    const { sanitizedHtml: detached } = sanitizeEmailHtml(
      '<footer><img src="https://cdn.example.com/a.png" onload="window.x=1"></footer>',
    );
    expect(detached).not.toContain('onload');

    const { sanitizedHtml: tmpl } = sanitizeEmailHtml('<template>{{x}}</template><p>t</p>');
    expect(tmpl).not.toContain('<template');

    const { sanitizedHtml: basics } = sanitizeEmailHtml(
      '<script>alert(1)</script><a href="javascript:alert(1)">x</a><p>ok</p>',
    );
    expect(basics).not.toContain('<script');
    expect(basics).not.toContain('javascript:');
    expect(basics).toContain('<p>ok</p>');

    // The style-attribute rule specifically — a tracking beacon and an
    // invisible overlay anchor both ride out on it.
    const { sanitizedHtml: styled } = sanitizeEmailHtml(
      '<div style="background-image:url(https://tracker.example/o)">hi</div>',
    );
    expect(styled).not.toContain('style=');
  });
});
