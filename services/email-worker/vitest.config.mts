import { cloudflareTest } from '@cloudflare/vitest-pool-workers';
import { defineConfig } from 'vitest/config';

// vitest-pool-workers 0.22 removed the `/config` subpath entrypoint, and with it
// `defineWorkersConfig`. The worker pool is now a Vite plugin: what used to sit at
// `test.poolOptions.workers` is passed straight to `cloudflareTest()`.
//
// The upstream codemod (`@cloudflare/vitest-pool-workers/codemods/vitest-v3-to-v4`)
// does not cover this file — it only rewrites `defineWorkersProject()` calls, so it
// leaves a `defineWorkersConfig()` call untouched while still rewriting the import.
// Running it here is a silent no-op; this migration is the codemod's transform applied
// by hand to the shape we actually use.
export default defineConfig({
  plugins: [cloudflareTest({ wrangler: { configPath: './wrangler.jsonc' } })],
});
