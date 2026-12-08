import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { publications } from '@nevarro/catalog';

/**
 * WHY THIS FILE EXISTS
 * ────────────────────
 * Two claims may never appear in public marketing copy, and both were in it.
 *
 *   **A catalog size.** `/login` and `/signup` told every visitor we had "a
 *   catalog of thousands". The catalog holds 575. A size written into a static
 *   dictionary cannot track the real one — it is wrong the next time
 *   `sync-from-seed.mjs` runs — so the rule is not "write the right number", it
 *   is "do not write a number here at all". Surfaces that genuinely need the
 *   figure derive it: `directoryMeta(page, all.length)` on `/newsletters`, and
 *   `CATALOG_SIZE = publications.length` in `pages/compare/comparisons.ts`.
 *
 *   **One-click subscribe.** The subscribe cascade has never had an edition
 *   verified delivered — the last measurement was 172 of 237 `CANDIDATE` with
 *   `verified` at 0. Promising a stranger with no account that one tap will
 *   subscribe them is the worst possible first impression, because the failure
 *   lands after they have already trusted us.
 *
 * SCOPE, STATED HONESTLY. The numeric rule is language-independent — digits are
 * digits in every locale this app ships. The effort-claim rule is checked
 * against **English only**: `en` is required by `LocalizedCopy` and is what every
 * translation is written from, so a new claim enters here first. A 20-language
 * denylist of ways to say "one tap" is not something this file can do well, and
 * pretending otherwise would be a guard that reads strict and is not. When
 * English changes, the translations are rewritten from it — which is the
 * workflow that caught all 20 locales carrying "in one tap" while a `grep` for
 * the English phrase found 3.
 */

const COPY_DIRS = ['src/pages/marketing', 'src/components/public'];

function copyModules(): Array<{ path: string; source: string }> {
  const out: Array<{ path: string; source: string }> = [];
  for (const dir of COPY_DIRS) {
    const abs = join(process.cwd(), dir);
    for (const name of readdirSync(abs)) {
      // Discovered by listing, not by an enumerated list — a new `*.copy.ts`
      // is covered the day it lands rather than the day someone remembers it.
      if (name.endsWith('.copy.ts')) {
        out.push({ path: `${dir}/${name}`, source: readFileSync(join(abs, name), 'utf8') });
      }
    }
  }
  return out;
}

/** Strip comments, so the rule cannot fail on its own explanation. */
function code(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('public marketing copy', () => {
  const modules = copyModules();

  it('scans the copy modules it thinks it does', () => {
    // Guard the guard. A listing that returned nothing would make every
    // assertion below pass over an empty set.
    expect(modules.length).toBeGreaterThanOrEqual(5);
    expect(modules.map((m) => m.path)).toContain('src/components/public/auth-demo.copy.ts');
    expect(modules.map((m) => m.path)).toContain('src/pages/marketing/stacks-section.copy.ts');
    for (const m of modules) expect(m.source.length).toBeGreaterThan(0);
  });

  it('never states a catalog size', () => {
    // Digits before the noun, in any language's block — the digits do not
    // translate. Also catches "10,000+" and "575 publications".
    const offenders: string[] = [];
    for (const { path, source } of modules) {
      const hits = [
        ...code(source).matchAll(/\d[\d,.\s]*\+?\s*(newsletters?|publications?|infolettres?)/gi),
      ];
      for (const hit of hits) offenders.push(`${path}: "${hit[0].trim()}"`);
    }
    expect(
      offenders,
      `a catalog size is written into static copy:\n${offenders.join('\n')}`,
    ).toEqual([]);
  });

  it('never says "thousands" of newsletters', () => {
    // The specific wording that shipped. Vaguer than a number and no more true:
    // 575 is not thousands.
    expect(publications.length).toBeLessThan(1000);
    const offenders: string[] = [];
    for (const { path, source } of modules) {
      if (/thousands/i.test(code(source))) offenders.push(path);
    }
    expect(offenders, `"thousands" in public copy:\n${offenders.join('\n')}`).toEqual([]);
  });

  it('never promises subscribing takes one click or one tap', () => {
    // English only — see the scope note at the top of this file.
    //
    // Matched as effort-word NEAR subscribe, within one sentence, rather than
    // as a bare "one click": `/pricing` says "One-click unsubscribe" and
    // `feature-showcase` describes the RFC 8058 one-click UNSUBSCRIBE header.
    // Those are a different mechanism that we do implement, and a rule that
    // fires on them is a rule someone deletes.
    const effortNearSubscribe =
      /\bone[- ](click|tap)\b[^.!?]{0,60}\bsubscrib/i.source +
      '|' +
      /\bsubscrib[^.!?]{0,60}\bin one (click|tap)\b/i.source;
    const rule = new RegExp(effortNearSubscribe, 'i');

    const offenders: string[] = [];
    for (const { path, source } of modules) {
      for (const line of code(source).split('\n')) {
        if (rule.test(line)) offenders.push(`${path}: ${line.trim().slice(0, 120)}`);
      }
    }
    expect(
      offenders,
      `one-click subscribe promised in public copy:\n${offenders.join('\n')}`,
    ).toEqual([]);
  });

  it('the unsubscribe rule is NOT caught — the exemption is real, not accidental', () => {
    // Proves the previous rule is scoped rather than merely silent: the phrasing
    // it must ignore, and the phrasing it must catch.
    const rule = new RegExp(
      /\bone[- ](click|tap)\b[^.!?]{0,60}\bsubscrib/i.source +
        '|' +
        /\bsubscrib[^.!?]{0,60}\bin one (click|tap)\b/i.source,
      'i',
    );
    expect(rule.test('One-click unsubscribe')).toBe(false);
    expect(rule.test('RFC 8058 one-click, a mailto fallback')).toBe(false);
    expect(rule.test('Subscribe to a whole stack in one tap.')).toBe(true);
    expect(rule.test('Search a catalog and subscribe in one click.')).toBe(true);
  });
});
