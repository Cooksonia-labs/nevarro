/**
 * Drive one publication's signup through rung 3 (real Chromium) and report.
 *
 * Exists to answer one question with evidence: rung 2 got a byte-identical 403
 * from all five Substack publications on `POST /api/v1/free?nojs=true`, the
 * action their own page supplies. That is the endpoint the rung-1 handler uses,
 * so ~30% of the catalog is refused above the transport layer. Does a real
 * browser — real TLS fingerprint, real HTTP/2, real JS, real client hints —
 * get a different answer?
 *
 * One publication per invocation, named explicitly. There is no batch mode on
 * purpose: every run is a real signup at a real publisher.
 *
 * Run: pnpm --filter @nevarro/api exec tsx scripts/rung3-probe.ts <domain> [--live]
 */

import { readFileSync } from 'node:fs';

import { signupWithBrowser } from '../src/services/signup/browser-signup.js';

const PROBE_BASE = 'probe-signup';
const PROBE_DOMAIN = 'in.nevarroapp.com';

const FINGERPRINT = JSON.parse(
  readFileSync(
    new URL('../../../services/search/data/signup_fingerprint.json', import.meta.url),
    'utf8',
  ),
) as { rows: Array<{ domain: string; signupUrl: string }> };

function slugFor(domain: string): string {
  return domain.replace(/\.(com|net|org|co|dev|email|io)$/, '').replace(/[^a-z0-9]+/gi, '-');
}

async function main() {
  const domain = process.argv[2];
  const live = process.argv.includes('--live');
  if (!domain) {
    console.error('usage: rung3-probe.ts <domain> [--live]');
    process.exit(1);
  }
  const row = FINGERPRINT.rows.find((r) => r.domain === domain);
  if (!row?.signupUrl) {
    console.error(`no signup_url in catalog for ${domain}`);
    process.exit(1);
  }

  const email = `${PROBE_BASE}+${slugFor(domain)}@${PROBE_DOMAIN}`;
  console.log(`domain:    ${domain}`);
  console.log(`signupUrl: ${row.signupUrl}`);
  console.log(`probe:     ${email}`);
  console.log(`mode:      ${live ? 'LIVE — a real signup' : 'DRY RUN — refusing to submit'}\n`);

  if (!live) {
    console.log('Pass --live to actually submit. Nothing was done.');
    return;
  }

  const started = Date.now();
  const res = await signupWithBrowser({}, { signupUrl: row.signupUrl, email });
  const ms = Date.now() - started;

  console.log('=== rung 3 result ===');
  console.log(`  outcome:       ${res.outcome}`);
  console.log(`  emailField:    ${res.emailField}`);
  console.log(`  selector:      ${res.emailSelector}`);
  console.log(`  finalUrl:      ${res.finalUrl}`);
  console.log(`  honeypots:     ${JSON.stringify(res.honeypotsLeftEmpty)}`);
  if (res.error) console.log(`  error:         ${res.error}`);
  console.log(`  elapsed:       ${(ms / 1000).toFixed(1)}s`);
  console.log(`\n  If this succeeded, look for mail at: ${email}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
