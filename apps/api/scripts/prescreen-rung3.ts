/**
 * Cheap pre-screen for the rung-3 candidates.
 *
 * `creatorscience.com` cost a full Chromium launch — process start, navigation,
 * ~300MB — to discover a Cloudflare managed challenge that a plain `GET` answers
 * in a couple of hundred milliseconds: `<title>Just a moment...</title>`, 6218
 * bytes, `challenge-platform`, zero forms. 169 candidates were queued behind
 * that same mistake.
 *
 * One GET per publication, and three outcomes:
 *
 *   CHALLENGE   an interstitial was served instead of the page. Demote to rung 4
 *               now — a browser will meet the same wall, and answering it would
 *               mean forging client hints or solving a CAPTCHA, both refused.
 *   FORM_FOUND  a postable form exists in the served HTML after all, so rung 2
 *               may have been under-assigned for this row.
 *   STILL_RUNG3 no form, no challenge. Only a browser can settle it, which is
 *               exactly what rung 3 is for.
 *
 * This verifies nothing. It corrects *candidate* assignment — the two counts
 * stay separate, always.
 *
 * Run: pnpm --filter @nevarro/api exec tsx scripts/prescreen-rung3.ts [--limit N]
 */

import { readFileSync, writeFileSync } from 'node:fs';

import {
  extractForms,
  isChallengePage,
  pickSignupForm,
} from '../src/services/signup/form-extract.js';
import { SIGNUP_USER_AGENT, SignupSession } from '../src/services/signup/http-session.js';

const dataUrl = (n: string) => new URL(`../../../services/search/data/${n}`, import.meta.url);
const PER_HOST_DELAY_MS = 1_500;
const CONCURRENCY = 4;

type Verdict = 'CHALLENGE' | 'FORM_FOUND' | 'STILL_RUNG3' | 'BLOCKED' | 'FETCH_FAILED';

interface Row {
  domain: string;
  signupUrl: string;
  verdict: Verdict;
  status?: number;
  bytes?: number;
  formMethod?: string;
  detail?: string;
}

const assignment = JSON.parse(readFileSync(dataUrl('rung_assignment.json'), 'utf8')) as {
  rows: Array<{ domain: string; rung: number; why: string; paid: boolean }>;
};
const fingerprint = JSON.parse(readFileSync(dataUrl('signup_fingerprint.json'), 'utf8')) as {
  rows: Array<{ domain: string; signupUrl: string }>;
};
const urlOf = new Map(fingerprint.rows.map((r) => [r.domain, r.signupUrl]));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Same conservative robots check the submission harness uses. */
async function robotsAllows(url: string): Promise<boolean> {
  const u = new URL(url);
  try {
    const res = await fetch(`${u.protocol}//${u.host}/robots.txt`, {
      headers: { 'User-Agent': SIGNUP_USER_AGENT },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return true;
    const text = await res.text();
    let applies = false;
    for (const raw of text.split('\n')) {
      const line = raw.split('#')[0]?.trim() ?? '';
      const [k, ...rest] = line.split(':');
      const key = (k ?? '').trim().toLowerCase();
      const val = rest.join(':').trim();
      if (key === 'user-agent') applies = val === '*';
      else if (key === 'disallow' && applies && val && u.pathname.startsWith(val)) return false;
    }
    return true;
  } catch {
    return true;
  }
}

async function screen(domain: string): Promise<Row> {
  const signupUrl = urlOf.get(domain) ?? `https://${domain}`;
  const base: Row = { domain, signupUrl, verdict: 'STILL_RUNG3' };

  if (!(await robotsAllows(signupUrl))) {
    return { ...base, verdict: 'BLOCKED', detail: 'robots' };
  }
  const session = new SignupSession({ dwellMs: 0 });
  try {
    const res = await session.get(signupUrl);
    const html = res.body;

    if (isChallengePage(html)) {
      return { ...base, verdict: 'CHALLENGE', status: res.status, bytes: html.length };
    }
    const form = pickSignupForm(extractForms(html, res.finalUrl));
    if (form) {
      return {
        ...base,
        verdict: 'FORM_FOUND',
        status: res.status,
        bytes: html.length,
        formMethod: form.method,
      };
    }
    return { ...base, status: res.status, bytes: html.length };
  } catch (err) {
    return { ...base, verdict: 'FETCH_FAILED', detail: (err as Error).message.slice(0, 100) };
  }
}

async function main() {
  const limitArg = process.argv.indexOf('--limit');
  const limit = limitArg > -1 ? Number(process.argv[limitArg + 1]) : 0;

  let targets = assignment.rows.filter((r) => r.rung === 3).map((r) => r.domain);
  if (limit) targets = targets.slice(0, limit);
  console.log(`Pre-screening ${targets.length} rung-3 candidates with one GET each.\n`);

  const rows: Row[] = [];
  const queue = [...targets];
  const started = Date.now();

  async function worker() {
    for (;;) {
      const domain = queue.shift();
      if (!domain) return;
      await sleep(PER_HOST_DELAY_MS);
      const row = await screen(domain);
      rows.push(row);
      if (rows.length % 25 === 0) {
        console.log(
          `  ${rows.length}/${targets.length}  (${Math.round((Date.now() - started) / 1000)}s)`,
        );
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  const counts: Record<string, number> = {};
  for (const r of rows) counts[r.verdict] = (counts[r.verdict] ?? 0) + 1;

  console.log(`\n=== Pre-screen of ${rows.length} rung-3 candidates ===\n`);
  for (const [k, v] of Object.entries(counts).sort((a, b) => b[1] - a[1])) {
    console.log(
      `  ${k.padEnd(14)} ${String(v).padStart(4)}  ${((100 * v) / rows.length).toFixed(1)}%`,
    );
  }

  const challenged = rows.filter((r) => r.verdict === 'CHALLENGE');
  console.log(`\n  >>> actually rung 4 (challenge on load): ${challenged.length}`);
  console.log(`  >>> browser runs saved: ${challenged.length} x (~300MB + ~11s)`);

  writeFileSync(
    dataUrl('rung3_prescreen.json'),
    JSON.stringify(
      {
        screenedAt: new Date().toISOString(),
        method:
          'One honest GET per rung-3 candidate. robots.txt honoured, rate limited, nothing submitted. Corrects CANDIDATE assignment only — verifies nothing.',
        counts,
        rows,
      },
      null,
      2,
    ) + '\n',
  );
  console.log(`\nwrote ${dataUrl('rung3_prescreen.json').pathname}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
