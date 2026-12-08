/**
 * Re-test the publications that answered with a challenge, from a named route.
 *
 * ## Why this exists separately from `locate-corpus.ts`
 *
 * A challenge is the one outcome that says something about the *publisher*
 * rather than about us — so it is the one most worth being sure of, and the one
 * we have least reason to trust from a single observation.
 *
 * Two facts made that concrete. Cloudflare challenges datacenter address ranges
 * by reputation, independent of who is behind them, so a 403 from a cloud host
 * may be about our ASN rather than the publisher's intent. And the verdict is
 * not even stable from one host: `moneycontrol.com` and `cbinsights.com` each
 * answered **403 on one run and 200 on the next**, hours apart, from the same
 * worker. One attempt is not evidence.
 *
 * So: **several attempts per row, and the same rows run from more than one
 * honest route.** A row that challenges every attempt from every route is a
 * publisher's deliberate human-only gate. Anything less is our network.
 *
 * ## What "honest route" means, and what it excludes
 *
 * Real Chromium, identifying itself as what it is. No forged user-agent, no
 * client-hint or TLS fingerprint spoofing, and **no residential proxies** —
 * buying the appearance of being a home user you are not is the network
 * equivalent of a forged fingerprint, and it is out of bounds for the same
 * reason. Publisher goodwill is what this product runs on.
 *
 * Routes are named, not disguised:
 *   ROUTE=sfo          the production worker (us-west)
 *   ROUTE=eu           a second cloud region
 *   ROUTE=residential  a direct connection
 *
 * Usage:
 *   ROUTE=residential pnpm --filter @nevarro/api exec tsx scripts/challenge-recheck.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { solveSignupForm } from '../src/services/signup/solve-form-browser.js';

const ROWS =
  process.env.RECHECK_ROWS ??
  fileURLToPath(new URL('./challenge-recheck-rows.json', import.meta.url));
const ROUTE = process.env.ROUTE ?? 'unnamed';
const OUT = process.env.RECHECK_OUT ?? `/tmp/challenge-recheck-${ROUTE}.jsonl`;
/** A single observation is not evidence — see the header. */
const ATTEMPTS = Number(process.env.RECHECK_ATTEMPTS ?? 3);
/** Politeness between attempts on the same host. */
const GAP_MS = Number(process.env.RECHECK_GAP_MS ?? 20_000);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The address a publisher actually sees, recorded so a result is attributable. */
async function egressIp(): Promise<string> {
  try {
    const r = await fetch('https://api.ipify.org', { signal: AbortSignal.timeout(10_000) });
    return (await r.text()).trim();
  } catch {
    return 'unknown';
  }
}

/**
 * Two known-good controls. A route that cannot reach the open internet cleanly
 * must not report on publishers — every row would come back challenged and read
 * as a wall of publisher refusals.
 */
async function assertCleanEgress(): Promise<void> {
  for (const url of ['https://example.com/', 'https://www.iana.org/domains/reserved']) {
    // A thrown fetch counts as challenged: a route that cannot complete the
    // request is no more trustworthy than one served an interstitial.
    let challenged: boolean;
    try {
      const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(20_000) });
      const body = await r.text();
      challenged =
        r.status === 403 || /just a moment|cf-browser-verification|challenge-platform/i.test(body);
    } catch {
      challenged = true;
    }
    if (challenged) {
      console.error(
        `EGRESS PREFLIGHT FAILED on ${url}.\n` +
          'This route cannot reach the open internet cleanly, so every result would be a\n' +
          "false negative wearing a publisher's name. Nothing was measured.",
      );
      process.exit(2);
    }
  }
}

(async () => {
  await assertCleanEgress();
  const ip = await egressIp();
  const rows: Array<{ domain: string; name: string; signup_url: string }> = JSON.parse(
    readFileSync(ROWS, 'utf8'),
  );

  console.log(`route=${ROUTE}  egress=${ip}  rows=${rows.length}  attempts=${ATTEMPTS}`);
  console.log('locate only — nothing is typed, clicked to submit, or posted\n');

  const out: unknown[] = [];
  for (const row of rows) {
    const attempts: Array<{ outcome: string; status: number | null }> = [];
    for (let i = 0; i < ATTEMPTS; i++) {
      if (i > 0) await sleep(GAP_MS);
      try {
        const r = await solveSignupForm(
          {},
          {
            signupUrl: row.signup_url,
            // Never sent: `locateOnly` returns before any typing.
            email: 'locate-only@in.nevarroapp.com',
            displayName: 'Locate Only',
            locateOnly: true,
          },
        );
        attempts.push({ outcome: r.outcome, status: r.status ?? null });
      } catch (err) {
        attempts.push({
          outcome: `THREW:${err instanceof Error ? err.message.slice(0, 40) : 'unknown'}`,
          status: null,
        });
      }
    }
    const blocked = attempts.filter(
      (a) => a.outcome === 'CHALLENGE_ON_LOAD' || a.outcome === 'PUBLISHER_REFUSED',
    ).length;
    const rec = {
      route: ROUTE,
      egressIp: ip,
      domain: row.domain,
      signupUrl: row.signup_url,
      attempts,
      blockedOf: `${blocked}/${ATTEMPTS}`,
      // Only a row blocked on EVERY attempt is a candidate for "deliberate
      // human-only gate", and even then only if every route agrees.
      consistentlyBlocked: blocked === ATTEMPTS,
    };
    out.push(rec);
    console.log(
      `  ${rec.consistentlyBlocked ? 'BLOCKED' : 'varies '} ${rec.blockedOf}  ${row.domain.padEnd(28)}` +
        attempts.map((a) => `${a.outcome}${a.status ? `(${a.status})` : ''}`).join(' '),
    );
    writeFileSync(OUT, out.map((x) => JSON.stringify(x)).join('\n'));
  }

  const consistent = (out as Array<{ consistentlyBlocked: boolean }>).filter(
    (r) => r.consistentlyBlocked,
  ).length;
  console.log(`\n${'='.repeat(60)}`);
  console.log(`route=${ROUTE}  egress=${ip}`);
  console.log(`  blocked on every attempt : ${consistent}/${out.length}`);
  console.log(`  varied between attempts  : ${out.length - consistent}/${out.length}`);
  console.log(`\n  ${OUT}`);
  console.log('\n  A row is a publisher gate only if it is blocked on every attempt');
  console.log('  from every route. One 403 is not evidence.');
})().catch((e) => {
  console.error('RUN FAILED', e);
  process.exit(1);
});
