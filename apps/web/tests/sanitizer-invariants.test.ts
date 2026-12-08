import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import DOMPurify from 'dompurify';
import { describe, expect, it, vi } from 'vitest';
import { sanitizeNewsletterHtml } from '../src/lib/reader/sanitize';

/**
 * WHY THIS FILE EXISTS
 * ────────────────────
 * `sanitizeNewsletterHtml` runs on publisher HTML in the reader's browser, and
 * that HTML is written by anyone who can email a user's alias. Several open
 * DOMPurify advisories are unreachable for us **only** because of how we call
 * it, not because of the version we are on:
 *
 *   GHSA-55q2-fjhq-7xh7  needs IN_PLACE + a hook that detaches an element
 *   GHSA-cmwh-pvxp-8882  needs setConfig() + an uponSanitizeAttribute hook
 *   GHSA-c2j3-45gr-mqc4  needs CUSTOM_ELEMENT_HANDLING + afterSanitizeElements
 *   GHSA-vxr8-fq34-vvx9  needs clearConfig() + RETURN_TRUSTED_TYPE
 *   GHSA-gvmj-g25r-r7wr  needs SAFE_FOR_TEMPLATES
 *
 * We use none of those options. That was an accident of style until this file
 * existed — nothing failed if someone added a hook, so the property that keeps
 * five advisories unreachable was surviving on luck and on nobody knowing it
 * mattered. Same class as the sealed-box tests: an invariant that has to
 * survive a refactor by someone who has never heard of it.
 *
 * DOMPurify hooks are registered on a **module-level singleton**, so a hook
 * added anywhere in the app changes this sanitizer's behaviour. That is why the
 * scan below covers every file that imports DOMPurify rather than just this one.
 *
 * If this test fails: do not delete it and do not loosen the assertion. Adding
 * any of those options re-opens a real XSS path on attacker-controlled HTML.
 * Re-read the advisories above and decide deliberately.
 */

// vitest runs with cwd = apps/web. `import.meta.url` is not a file: URL under
// the jsdom environment, so resolve from cwd instead.
const WEB_SRC = join(process.cwd(), 'src');

/** Options whose presence re-opens one of the advisories listed above. */
const FORBIDDEN_DOMPURIFY_APIS = [
  'addHook',
  'setConfig',
  'clearConfig',
  'removeHook', // implies hooks are in use somewhere
  'IN_PLACE',
  'CUSTOM_ELEMENT_HANDLING',
  'RETURN_TRUSTED_TYPE',
  'SAFE_FOR_TEMPLATES',
] as const;

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return walk(full);
    return /\.(ts|tsx|js|jsx)$/.test(entry.name) ? [full] : [];
  });
}

function filesImportingDomPurify(root: string): { path: string; source: string }[] {
  return walk(root)
    .map((path) => ({ path, source: readFileSync(path, 'utf8') }))
    .filter(({ source }) => /from\s+['"](isomorphic-)?dompurify['"]/.test(source));
}

describe('reader sanitizer invariants', () => {
  it('passes exactly the expected config to DOMPurify.sanitize', () => {
    const spy = vi.spyOn(DOMPurify, 'sanitize');
    sanitizeNewsletterHtml('<p>hello</p>');

    expect(spy).toHaveBeenCalledTimes(1);
    const config = spy.mock.calls[0][1] as Record<string, unknown>;

    // Pinned deliberately. A change here is a change to what attacker-authored
    // markup is allowed to reach the reader's DOM.
    expect(config.ALLOW_DATA_ATTR).toBe(false);
    expect(config.FORBID_TAGS).toEqual([
      'style',
      'script',
      'iframe',
      'object',
      'embed',
      'form',
      'input',
      'button',
    ]);
    expect(config.FORBID_ATTR).toEqual(['style', 'onerror', 'onload', 'onclick']);

    // The allowlists are explicit, not the DOMPurify default profile.
    expect(Array.isArray(config.ALLOWED_TAGS)).toBe(true);
    expect(Array.isArray(config.ALLOWED_ATTR)).toBe(true);
    expect(config.ALLOWED_TAGS).not.toContain('script');
    expect(config.ALLOWED_TAGS).not.toContain('iframe');
    expect(config.ALLOWED_ATTR).not.toContain('style');
    expect(config.ALLOWED_ATTR).not.toContain('srcdoc');

    // None of the advisory-enabling options may appear in the config we pass.
    for (const option of FORBIDDEN_DOMPURIFY_APIS) {
      expect(config, `config must not set ${option}`).not.toHaveProperty(option);
    }

    spy.mockRestore();
  });

  it('registers no DOMPurify hooks and uses no advisory-enabling option anywhere in apps/web', () => {
    const importers = filesImportingDomPurify(WEB_SRC);

    // Guard the guard: if this drops to zero the scan below is vacuous and
    // would pass forever while proving nothing.
    expect(importers.length).toBeGreaterThan(0);

    const offences = importers.flatMap(({ path, source }) =>
      FORBIDDEN_DOMPURIFY_APIS.filter((api) => source.includes(api)).map(
        (api) => `${path.replace(WEB_SRC, 'apps/web/src')} uses ${api}`,
      ),
    );

    expect(
      offences,
      'A DOMPurify hook or unsafe option was introduced. DOMPurify hooks are ' +
        'registered on a module-level singleton, so this changes the newsletter ' +
        'sanitizer for the whole app and re-opens the advisories listed at the ' +
        'top of this file on attacker-authored HTML. See the header comment.',
    ).toEqual([]);
  });

  it('neutralizes the markup shapes the advisories rely on', () => {
    // Not a claim these are exploitable for us — they are not, given the config
    // above. They are here so a config change that *would* let them through
    // fails loudly rather than silently.
    const customElement = sanitizeNewsletterHtml(
      '<my-widget onclick="alert(1)" title="t">x</my-widget><p>after</p>',
    );
    expect(customElement).not.toContain('onclick');
    expect(customElement).not.toContain('<my-widget');
    expect(customElement).toContain('<p>after</p>');

    const detachedImage = sanitizeNewsletterHtml(
      '<footer><img src="x" onload="window.x=1"></footer>',
    );
    expect(detachedImage).not.toContain('onload');

    const templateExpression = sanitizeNewsletterHtml('<template>{{x}}</template><p>t</p>');
    expect(templateExpression).not.toContain('<template');

    // The plain basics, so a wholesale config regression cannot pass either.
    expect(sanitizeNewsletterHtml('<script>alert(1)</script><p>ok</p>')).toBe('<p>ok</p>');
    expect(sanitizeNewsletterHtml('<a href="javascript:alert(1)">x</a>')).not.toContain(
      'javascript:',
    );
    expect(sanitizeNewsletterHtml('<div style="position:fixed">x</div>')).not.toContain('style=');
  });
});
