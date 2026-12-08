import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * WHY THIS FILE EXISTS
 * ────────────────────
 * Zod 4 decides whether it can JIT-compile fast validators by running
 * `try { Function('') } catch {}` at first use. Under the app's `script-src`
 * that probe is reported as a `securitypolicyviolation` — harmless (Zod
 * swallows the throw and uses the interpreted path) but permanent noise in the
 * CSP reports, where it would obscure real violations.
 *
 * `config({ jitless: true })` skips the probe. The catch is WHEN it runs: ES
 * modules evaluate every import before the importing module's body, and the
 * probe fires as soon as the first schema is constructed. Calling `config()`
 * inside `main.tsx`'s body is therefore too late.
 *
 * That is measured, not theorised. With the call in `main.tsx` the violation
 * still fired, from an earlier bundle chunk than `main.tsx` itself. Moving it
 * into a side-effect module imported FIRST took the built app from 1 violation
 * to 0.
 *
 * So the ordering is load-bearing and invisible: move the import down and
 * nothing breaks, nothing warns, and the violation quietly returns. Hence this.
 */

const WEB_ROOT = process.cwd();

describe('zod jitless configuration', () => {
  const main = readFileSync(join(WEB_ROOT, 'src/main.tsx'), 'utf8');
  const configModule = readFileSync(join(WEB_ROOT, 'src/lib/zod-config.ts'), 'utf8');

  it('sets jitless in a dedicated side-effect module', () => {
    expect(configModule).toMatch(/config\(\{\s*jitless:\s*true\s*\}\)/);
  });

  it('imports that module before anything else in main.tsx', () => {
    const imports = [...main.matchAll(/^import\s+(?:.*?\s+from\s+)?['"]([^'"]+)['"];?$/gm)].map(
      (m) => m[1],
    );

    expect(imports.length, 'no imports parsed — the regex has drifted').toBeGreaterThan(3);
    expect(
      imports[0],
      'The zod-config side-effect import must be FIRST in main.tsx. ES modules ' +
        'evaluate imports before the module body, and Zod probes for eval as soon ' +
        'as the first schema is constructed — so anything imported above this ' +
        'silently reintroduces a script-src violation that nothing else will catch.',
    ).toBe('./lib/zod-config');
  });

  it('does not configure zod inside main.tsx instead', () => {
    // The shape that looks equivalent and is not.
    expect(
      main,
      'Configuring zod in main.tsx runs after its imports have already built ' +
        'schemas. Keep it in lib/zod-config.ts, imported first.',
    ).not.toMatch(/config\(\{\s*jitless/);
  });
});
