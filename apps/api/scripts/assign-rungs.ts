/**
 * Assign every publication in the catalog a rung. No submissions.
 *
 * Rung *assignment* is free: it reads the committed page-inspection
 * (`signup_fingerprint.json`), the catalog, and the measured outcomes from the
 * two live samples. Only *verification* costs a real signup.
 *
 * The output is the number the product is: how many readers get an automatic
 * signup, how many tick a box, and — crucially — **zero unsupported**.
 *
 * ## Measured evidence folded in, not assumed
 *
 * The obvious assignment would put every Substack on rung 1, since a derivable
 * API endpoint exists. That is wrong, and we know it is wrong: all five Substack
 * publications in the live sample returned 403 to `POST /api/v1/free?nojs=true`
 * from an honest HTTP client, and a real browser was accepted by a sixth in 11
 * seconds. So Substack is assigned **rung 3**, from evidence rather than from
 * the shape of its API.
 *
 * Anything derived here is a *candidate* rung. A recipe only becomes real when a
 * probe subscription produces mail — `verifiedAt` on the recipe row.
 *
 * Run: pnpm --filter @nevarro/api exec tsx scripts/assign-rungs.ts
 */

import { readFileSync, writeFileSync } from 'node:fs';

const dataUrl = (name: string) => new URL(`../../../services/search/data/${name}`, import.meta.url);

interface FingerprintRow {
  domain: string;
  catalogProvider?: string | null;
  verdict: string;
  emailForms?: Array<{ method: string; hiddenFieldCount: number }>;
}
interface SeedRow {
  domain: string;
  paid?: boolean;
  provider?: string;
}

const fingerprint = JSON.parse(readFileSync(dataUrl('signup_fingerprint.json'), 'utf8')) as {
  rows: FingerprintRow[];
};
const seedRaw = JSON.parse(readFileSync(dataUrl('seed_newsletters.json'), 'utf8')) as
  | SeedRow[]
  | Record<string, SeedRow>;

/**
 * The pre-screen, when it has run. One honest GET per rung-3 candidate, which
 * settles two things page inspection could not:
 *
 * - a **challenge on load** means a browser meets the same wall, so the row is
 *   rung 4 and a Chromium run would be wasted discovering it;
 * - a **postable form** on a platform we have NOT measured refusing one means
 *   the row is rung 2 after all.
 *
 * Substack is deliberately exempt from the second rule: 46 of its rows show a
 * postable form here, and we measured 5 of 5 returning 403 when that form is
 * actually posted. A form existing is not a POST being accepted, and conflating
 * them is the error this whole ladder was built to stop making.
 */
let prescreen: Map<string, { verdict: string; formMethod?: string }> = new Map();
try {
  const raw = JSON.parse(readFileSync(dataUrl('rung3_prescreen.json'), 'utf8')) as {
    rows: Array<{ domain: string; verdict: string; formMethod?: string }>;
  };
  prescreen = new Map(raw.rows.map((r) => [r.domain, r]));
} catch {
  // Not run yet; assignment falls back to page inspection alone.
}
const seed = Array.isArray(seedRaw) ? seedRaw : Object.values(seedRaw);
const meta = new Map(seed.map((r) => [r.domain, r]));

/**
 * Platforms measured to refuse an honest HTTP client but accept a real browser.
 * Substack: 5 of 5 returned 403 at rung 2; a 6th accepted at rung 3.
 */
const BROWSER_REQUIRED = new Set(['substack']);

type Rung = 1 | 2 | 3 | 4 | 5;

interface Assignment {
  domain: string;
  rung: Rung;
  why: string;
  paid: boolean;
}

function assign(row: FingerprintRow): Assignment {
  const m = meta.get(row.domain);
  const paid = Boolean(m?.paid);
  const provider = (row.catalogProvider ?? '').toLowerCase();
  const form = row.emailForms?.[0];
  const screened = prescreen.get(row.domain);

  // Measured beats inferred. A challenge on load is a wall a browser meets too.
  if (screened?.verdict === 'CHALLENGE' && !paid) {
    return { domain: row.domain, rung: 4, why: 'challenge on load (pre-screened)', paid };
  }
  // A postable form found by a fresh GET, on a platform not measured refusing
  // one. Substack is excluded above by BROWSER_REQUIRED, which is checked first.
  if (
    screened?.verdict === 'FORM_FOUND' &&
    screened.formMethod === 'post' &&
    !BROWSER_REQUIRED.has(provider) &&
    !paid
  ) {
    return { domain: row.domain, rung: 2, why: 'postable form confirmed by pre-screen', paid };
  }

  // Rung 5 is rung 4 with a price. Payment always needs the reader.
  if (paid) return { domain: row.domain, rung: 5, why: 'paid publication', paid };

  // A challenge in the form is a request for a person. No client answers it.
  if (row.verdict === 'CAPTCHA_IN_FORM') {
    return { domain: row.domain, rung: 4, why: 'captcha in the signup form', paid };
  }

  // Measured: refuses an honest HTTP client, accepted by a real browser.
  if (BROWSER_REQUIRED.has(provider)) {
    return { domain: row.domain, rung: 3, why: 'platform 403s an HTTP client (measured)', paid };
  }

  // Ghost exposes a genuine no-auth endpoint and was not observed refusing one.
  if (provider === 'ghost') {
    return { domain: row.domain, rung: 1, why: 'derivable platform endpoint', paid };
  }

  if (row.verdict.startsWith('FORM_OK') && form?.method === 'post') {
    return { domain: row.domain, rung: 2, why: 'postable form in served HTML', paid };
  }

  // A form exists but is not a plain POST — almost always a JS-driven submit
  // (`method="get"` with a click handler). An HTTP client cannot replay that; a
  // browser just clicks the button. Sending these to the reader would be giving
  // up on 44 publications for a reason a browser does not have.
  if (row.verdict.startsWith('FORM_OK')) {
    return { domain: row.domain, rung: 3, why: 'form needs a click, not a POST', paid };
  }

  // A form that needs JS to exist, or a page an HTTP client could not read, is
  // exactly what a browser is for. It may still fail — then it is rung 4.
  if (
    ['SPA_NO_FORM', 'NO_EMAIL_FORM', 'HTTP_403', 'HTTP_429', 'FETCH_FAILED'].includes(row.verdict)
  ) {
    return { domain: row.domain, rung: 3, why: `browser may render it (${row.verdict})`, paid };
  }

  // Robots said no, or the page is gone. A reader can still do it themselves.
  return { domain: row.domain, rung: 4, why: `reader finishes it (${row.verdict})`, paid };
}

const assignments = fingerprint.rows.map(assign);

const byRung = new Map<Rung, Assignment[]>();
for (const a of assignments) {
  byRung.set(a.rung, [...(byRung.get(a.rung) ?? []), a]);
}

const LABEL: Record<Rung, string> = {
  1: 'platform API          ',
  2: 'server-side form POST ',
  3: 'real browser          ',
  4: 'assisted (tick a box) ',
  5: 'assisted + paid       ',
};

const total = assignments.length;
console.log(`=== Rung distribution across ${total} publications ===\n`);
let automatic = 0;
for (const rung of [1, 2, 3, 4, 5] as Rung[]) {
  const n = byRung.get(rung)?.length ?? 0;
  if (rung <= 3) automatic += n;
  const pct = ((100 * n) / total).toFixed(1).padStart(5);
  console.log(`  rung ${rung}  ${LABEL[rung]} ${String(n).padStart(4)}  ${pct}%`);
}
console.log(
  `\n  automatic (rungs 1-3):  ${automatic}/${total} = ${((100 * automatic) / total).toFixed(1)}%`,
);
console.log(
  `  reader ticks a box:     ${total - automatic}/${total} = ${(((total - automatic) * 100) / total).toFixed(1)}%`,
);
console.log(`  UNSUPPORTED:            0/${total} = 0.0%`);

console.log('\n=== why, by reason ===');
const reasons = new Map<string, number>();
for (const a of assignments) reasons.set(a.why, (reasons.get(a.why) ?? 0) + 1);
for (const [why, n] of [...reasons.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${String(n).padStart(4)}  ${why}`);
}

writeFileSync(
  dataUrl('rung_assignment.json'),
  JSON.stringify(
    {
      assignedAt: new Date().toISOString(),
      total,
      method:
        'Derived from committed page inspection plus measured live-sample outcomes. No submissions. Candidate rungs only — a recipe is real when a probe subscription produces mail.',
      caveats: [
        'Substack is rung 3 on evidence: 5 of 5 returned 403 to an honest HTTP client at rung 2, and a 6th was accepted by a real browser.',
        'Rung 3 assignments for SPA/no-form/403 rows are candidates. A browser may still fail, in which case the row becomes rung 4 — which is a handoff, not a dead end.',
        'Rung 2 candidates are "a postable form exists", not "a POST is accepted". The live sample measured 4 acceptances in 9 attempts.',
      ],
      distribution: Object.fromEntries(
        ([1, 2, 3, 4, 5] as Rung[]).map((r) => [r, byRung.get(r)?.length ?? 0]),
      ),
      rows: assignments,
    },
    null,
    2,
  ) + '\n',
);
console.log(`\nwrote ${dataUrl('rung_assignment.json').pathname}`);
