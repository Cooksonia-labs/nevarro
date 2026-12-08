/**
 * Serially re-resolve the domains production is missing a logo for.
 *
 * Boots just `logoRoutes()` with the **real** `fetch` and drives it through
 * `app.inject()`, so it exercises the exact code path the endpoint runs — no
 * database, no auth, no server. Lives in `apps/api/scripts` rather than a
 * scratch directory because workspace deps do not resolve from outside it.
 *
 *   pnpm --filter @nevarro/api tsx scripts/probe-logo-misses.ts [domain ...]
 *
 * **Serially, deliberately.** `followups/newsletter-logo-coverage.md` records
 * that probing concurrently makes Google rate-limit, which reads as a worse miss
 * rate and then gets locked in by the negative cache. One at a time is slower and
 * is the only way to get a number worth quoting.
 */
import Fastify from 'fastify';
import { imageWidth } from '../src/services/image-size.js';
import { logoRoutes } from '../src/routes/logo.js';

/** The 29 domains measured as 404 against production on 2026-09-15. */
const PRODUCTION_MISSES = [
  'afterschool.dev',
  'aliedwards.substack.com',
  'androidweekly.net',
  'cogitospace.com',
  'condia.com',
  'dbweekly.com',
  'devopsweekly.com',
  'exchange-art.ghost.io',
  'gcpweekly.com',
  'hometally.ghost.io',
  'iosdevweekly.com',
  'kotlinweekly.net',
  'lithub.com',
  'lovetovisititaly.substack.com',
  'lynalden.com',
  'marisavic.substack.com',
  'menabytes.com',
  'millieameliacreates.substack.com',
  'outdoorwiseliving.substack.com',
  'phpweekly.com',
  'postgresweekly.com',
  'sich.substack.com',
  'theweeklydrop.com',
  'tldr.tech',
  'tonihammersley.substack.com',
  'wamda.com',
  'whitneymagic.substack.com',
  'wjamesau.substack.com',
  'yourstory.com',
];

async function main(): Promise<void> {
  const domains = process.argv.slice(2).length ? process.argv.slice(2) : PRODUCTION_MISSES;
  const app = Fastify({ logger: false });
  await app.register(logoRoutes());

  let resolved = 0;
  for (const domain of domains) {
    const started = Date.now();
    const res = await app.inject({ method: 'GET', url: `/logo?domain=${domain}` });
    const ms = Date.now() - started;
    if (res.statusCode === 200) {
      const width = imageWidth(res.rawPayload);
      resolved += 1;
      console.log(`  200  ${String(width ?? '?').padStart(4)}px  ${domain}  (${ms}ms)`);
    } else {
      console.log(`  ${res.statusCode}  ${'—'.padStart(6)}  ${domain}  (${ms}ms)`);
    }
  }

  console.log(`\n${resolved}/${domains.length} resolved (was 0/${domains.length} in production)`);
  await app.close();
}

await main();
