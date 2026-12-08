import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The dependency boundary, enforced.
 *
 * `eslint.config.js` already restricts vendor SDK *imports* to
 * `services/ai/providers/`. This is the second belt, and it catches two things
 * ESLint cannot:
 *
 * 1. **A declared dependency.** ESLint reads source, not `package.json`. A
 *    vendor SDK added to `apps/web` or a shared package would ship in the
 *    browser bundle without a single import to flag.
 * 2. **A rule that got deleted.** A lint rule is only load-bearing while it
 *    exists; this asserts the outcome rather than the mechanism.
 *
 * If this fails, the fix is almost never to widen the allowlist — it is to move
 * the vendor call into a provider and have the caller use the AI service.
 */

const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));

/** The only directory permitted to name a model vendor. */
const PROVIDERS_DIR = join('apps', 'api', 'src', 'services', 'ai', 'providers');

/** Import specifiers that mean "a model vendor's own client". */
const VENDOR_SDK =
  /(?:from|require\()\s*['"](@anthropic-ai\/|@google\/gen(?:erative-)?ai|@google-cloud\/vertexai|openai|@mistralai\/|cohere-ai|@aws-sdk\/client-bedrock-runtime)/;

/** Dependency names that mean the same thing in a package.json. */
const VENDOR_DEP =
  /^(@anthropic-ai\/|@google\/gen(?:erative-)?ai|@google-cloud\/vertexai|openai$|@mistralai\/|cohere-ai$|@aws-sdk\/client-bedrock-runtime$)/;

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', '.git', 'refs']);
const SOURCE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs)$/;

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

describe('AI vendor SDKs stay behind the provider boundary', () => {
  const sourceRoots = ['apps/api/src', 'apps/web/src', 'apps/extension/src', 'packages'].map((p) =>
    join(REPO_ROOT, p),
  );

  it('are imported only from the providers directory', () => {
    const offenders: string[] = [];

    for (const root of sourceRoots) {
      for (const file of walk(root)) {
        if (!SOURCE_EXT.test(file)) continue;
        const rel = relative(REPO_ROOT, file);
        if (rel.startsWith(PROVIDERS_DIR + sep)) continue;
        if (VENDOR_SDK.test(readFileSync(file, 'utf8'))) offenders.push(rel);
      }
    }

    expect(offenders).toEqual([]);
  });

  /**
   * React components, Fastify routes, Assistant and Stack Review domain logic,
   * and Prisma code are named explicitly in the requirement, so they are named
   * explicitly here — a regex that silently stopped matching would otherwise
   * pass this suite forever.
   */
  it('are absent from the layers that must never know a vendor', () => {
    const layers = [
      'apps/api/src/routes',
      'apps/api/src/services/ask',
      'apps/api/src/services/stack-review',
      'apps/api/src/services/insights',
      // The digest writes outbound mail and now asks a model for its subject
      // line. It goes through the AI service like everything else.
      'apps/api/src/services/digest',
      'apps/web/src/components',
      'apps/api/src/db.ts',
      // The generic AI service and registry sit above the providers and must
      // stay vendor-blind too.
      'apps/api/src/services/ai/ai-service.ts',
      'apps/api/src/services/ai/provider-registry.ts',
      'apps/api/src/services/ai/types.ts',
    ];

    for (const layer of layers) {
      const full = join(REPO_ROOT, layer);
      const files = statSync(full).isDirectory() ? walk(full) : [full];
      for (const file of files) {
        if (!SOURCE_EXT.test(file)) continue;
        expect(
          VENDOR_SDK.test(readFileSync(file, 'utf8')),
          `${relative(REPO_ROOT, file)} imports a model vendor SDK`,
        ).toBe(false);
      }
    }
  });

  /**
   * ESLint reads source, not package.json — a vendor SDK added to apps/web
   * would ship in the browser bundle with no import for the rule to flag.
   */
  it('are declared as a dependency only by the API, which owns the providers', () => {
    const manifests = [
      'package.json',
      'apps/api/package.json',
      'apps/web/package.json',
      'apps/mobile/package.json',
      'apps/extension/package.json',
      'packages/api-client/package.json',
      'packages/hooks/package.json',
      'packages/ui/package.json',
      'packages/email/package.json',
    ];

    /**
     * `apps/api` is the only workspace that may declare one, because
     * `services/ai/providers/` lives there. Everything else — and especially
     * `apps/web`, where a vendor SDK would ship to the browser along with
     * whatever credential it needed — must still have none.
     *
     * Deliberately a per-manifest allowance rather than dropping the SDK from
     * `VENDOR_DEP`: the regex is what the other two cases in this file match
     * on, and weakening it there would stop this suite noticing a Gemini import
     * in a React component.
     */
    const PROVIDER_WORKSPACE = 'apps/api/package.json';

    const offenders: string[] = [];
    for (const manifest of manifests) {
      const pkg = JSON.parse(readFileSync(join(REPO_ROOT, manifest), 'utf8')) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const names = [
        ...Object.keys(pkg.dependencies ?? {}),
        ...Object.keys(pkg.devDependencies ?? {}),
      ];
      for (const name of names) {
        if (!VENDOR_DEP.test(name)) continue;
        if (manifest === PROVIDER_WORKSPACE) continue;
        offenders.push(`${manifest}: ${name}`);
      }
    }

    expect(offenders).toEqual([]);
  });
});
