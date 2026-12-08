import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serviceStateForSource } from '../src/services/capability/service-state.js';

/**
 * One derivation, one entry point.
 *
 * `deriveServiceState` takes `paid` and `hasSignupUrl` as **optional**, which is
 * right for the rule tests — they vary one axis at a time and should not have to
 * restate the others — and wrong for production, where omitting either silently
 * changes the answer and the compiler says nothing.
 *
 * That is not hypothetical. `backfill-capability.ts` passed only `feedState` and
 * `recipe`. `signup_recipes` is empty in every environment, so the recipe is
 * always null, so every row without a full feed derived `NEEDS_RECIPE` — "there
 * is nothing this reader can do" — including rows whose signup page we hold and
 * could open for them. Running it would have marked the catalogue routeless and
 * reverted what the live path had just recorded, and nothing would have failed.
 *
 * So the guard below is written to catch the **next** one, not that one.
 */

const API_ROOT = fileURLToPath(new URL('..', import.meta.url));

/** The single file allowed to call the raw derivation: the wrapper's own home. */
const ENTRY_POINT = join('src', 'services', 'capability', 'service-state.ts');

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (entry.endsWith('.ts') || entry.endsWith('.js')) out.push(full);
  }
  return out;
}

/**
 * Comments are stripped before matching.
 *
 * Every explanation of this rule — including the one above — names
 * `deriveServiceState`, so a scanner that matched raw text would be satisfied by
 * prose and would pass with the call still there. A guard that a comment can
 * appease is not a guard.
 */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

function code(path: string): string {
  return stripComments(readFileSync(path, 'utf8'));
}

const CALLS_RAW = /\bderiveServiceState\s*\(/;

describe('the scanner reads code, not prose', () => {
  // No production file happens to name the call inside a comment today, so
  // stripping is inert against the current tree and the guard would pass
  // without it. That is exactly how this protection rots: it looks present,
  // nothing exercises it, and the first explanatory comment to mention the call
  // silently disarms the rule. So the stripper is tested on its own.
  it('ignores a call named in a line comment', () => {
    expect(CALLS_RAW.test(stripComments('// call deriveServiceState(x) here\nconst a = 1;'))).toBe(
      false,
    );
  });

  it('ignores a call named in a block comment', () => {
    expect(CALLS_RAW.test(stripComments('/** use deriveServiceState(x) */\nconst a = 1;'))).toBe(
      false,
    );
  });

  it('still sees a real call', () => {
    // The half that matters: stripping must not be so eager it blinds the rule.
    expect(CALLS_RAW.test(stripComments('const s = deriveServiceState({});'))).toBe(true);
  });
});

describe('service state has one production entry point', () => {
  const files = [...walk(join(API_ROOT, 'src')), ...walk(join(API_ROOT, 'scripts'))];

  it('finds files to scan at all', () => {
    // A zero-match result is what looking in the wrong place produces, so the
    // scan proves it has a corpus before it proves anything about that corpus.
    expect(files.length).toBeGreaterThan(50);
  });

  it('is the only place that calls the raw derivation', () => {
    const offenders = files
      .filter((f) => !f.endsWith(ENTRY_POINT))
      .filter((f) => CALLS_RAW.test(code(f)))
      .map((f) => f.slice(API_ROOT.length));

    // Not "prefer the wrapper" — a direct call can omit `paid` or
    // `hasSignupUrl` and derive a different answer for the same publication.
    expect(offenders).toEqual([]);
  });

  it('keeps the exception earning its place', () => {
    // A blanket allowance that stops matching anything is a guard that has
    // quietly stopped guarding. If the wrapper moves, this fails and someone
    // has to point the rule at wherever it went.
    const entry = files.find((f) => f.endsWith(ENTRY_POINT));
    expect(entry).toBeDefined();
    expect(CALLS_RAW.test(code(entry!))).toBe(true);
  });
});

describe('serviceStateForSource reads both facts off the row', () => {
  const noFeed = { feedState: 'NONE' as const, recipe: null };

  it('a signup page is a route, not a dead end', () => {
    expect(
      serviceStateForSource({
        ...noFeed,
        source: { signupUrl: 'https://example.com/subscribe', paid: false },
      }),
    ).toBe('ASSISTED');
  });

  it('and states the price when there is one', () => {
    expect(
      serviceStateForSource({
        ...noFeed,
        source: { signupUrl: 'https://example.com/subscribe', paid: true },
      }),
    ).toBe('ASSISTED_PAID');
  });

  it('still admits a genuine dead end', () => {
    // The invariant must not be met by pretending. Nowhere to send the reader
    // is the honest backlog, and saying otherwise would hide it.
    expect(serviceStateForSource({ ...noFeed, source: { signupUrl: null, paid: false } })).toBe(
      'NEEDS_RECIPE',
    );
  });

  it('a full feed outranks everything else', () => {
    expect(
      serviceStateForSource({
        feedState: 'FULL',
        recipe: null,
        source: { signupUrl: null, paid: true },
      }),
    ).toBe('SERVED_BY_FEED');
  });
});
