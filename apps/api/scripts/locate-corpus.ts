/**
 * LOCATE-ONLY corpus measurement, run from the machine the solver runs on.
 *
 * Answers one question across the whole catalog: on how many publications can
 * we reach the signup page and identify the email field the solver would fill?
 *
 * ## What this deliberately does NOT do
 *
 * It never types, never clicks a submit control, never posts anything. Nobody
 * is subscribed to anything by this script. Locating a field and submitting one
 * are different claims and are never merged into one number.
 *
 * ## Why it runs here
 *
 * Every previous corpus figure was taken from a sandbox whose egress Cloudflare
 * has flagged, where a 403 interstitial is recorded as a legitimate
 * `CHALLENGE_ON_LOAD` outcome — indistinguishable from a real publisher
 * defence. Measured minutes ago: this host returns 200 for
 * `morningbrew.com/subscribe`; the sandbox returns 403.
 *
 * Uses the real solver primitives (`observeAllFramesDetailed`,
 * `waitForFieldsToSettle`, `chooseEmailField`, `isChallengeHtml`), not a
 * reimplementation — a measurement of different code would answer a different
 * question.
 */
import { chromium, type Browser, type Page } from 'playwright';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  observeAllFramesDetailed,
  waitForFieldsToSettle,
  isChallengeHtml,
  type DrivablePageMulti,
} from '../src/services/signup/solve-form-browser.js';
import { chooseEmailField } from '../src/services/signup/solve-form.js';

const CATALOG =
  process.env.LOCATE_CATALOG ??
  fileURLToPath(new URL('../../../services/search/data/seed_newsletters.json', import.meta.url));
const OUT = process.env.LOCATE_OUT ?? '/tmp/locate-results.jsonl';
// Four was too many for at least one publisher: `tldr.tech` answered 429 to
// three of its own entries in the same run, and two other sites throttled as
// well. Six rows were recorded as failures that were nothing of the kind. One
// is the honest default; raise it only with a serial re-run of anything that
// answers 429.
const CONCURRENCY = Number(process.env.LOCATE_CONCURRENCY ?? 1);
const NAV_TIMEOUT_MS = 30_000;

type Row = {
  domain: string;
  name: string;
  signupUrl: string;
  paid: boolean;
  status: number | null;
  outcome: 'LOCATED' | 'CHALLENGE_ON_LOAD' | 'NO_EMAIL_FIELD' | 'NO_FIELDS_AT_ALL' | 'NAV_FAILED';
  score: number | null;
  fieldsSeen: number;
  frameFailures: number;
  detail: string;
};

function loadCatalog(): Array<{
  domain: string;
  name: string;
  signup_url: string;
  paid?: boolean;
}> {
  const parsed = JSON.parse(readFileSync(CATALOG, 'utf8'));
  const entries = Array.isArray(parsed) ? parsed : (parsed.newsletters ?? parsed.items ?? []);
  return entries.filter((e: { signup_url?: string }) => Boolean(e.signup_url));
}

async function measureOne(
  browser: Browser,
  entry: {
    domain: string;
    name: string;
    signup_url: string;
    paid?: boolean;
  },
): Promise<Row> {
  const base: Row = {
    domain: entry.domain,
    name: entry.name,
    signupUrl: entry.signup_url,
    paid: Boolean(entry.paid),
    status: null,
    outcome: 'NAV_FAILED',
    score: null,
    fieldsSeen: 0,
    frameFailures: 0,
    detail: '',
  };

  // Real Chromium, stock user agent. No forged UA, client hints or TLS
  // fingerprint — a number obtained by pretending to be a different browser
  // would not describe the product we ship.
  const context = await browser.newContext();
  const page: Page = await context.newPage();
  try {
    let status: number | null = null;
    try {
      const resp = await page.goto(entry.signup_url, {
        waitUntil: 'domcontentloaded',
        timeout: NAV_TIMEOUT_MS,
      });
      status = resp?.status() ?? null;
    } catch (err) {
      base.detail = (err instanceof Error ? err.message : String(err))
        .split('\n')[0]!
        .slice(0, 120);
      return base;
    }
    base.status = status;

    const html = await page.content().catch(() => '');
    if (isChallengeHtml(html) || status === 403) {
      base.outcome = 'CHALLENGE_ON_LOAD';
      base.detail = `status=${status}`;
      return base;
    }

    // The real settle logic: a fixed timeout observed JS-rendered pages before
    // they rendered and reported zero fields on pages that had 22.
    await waitForFieldsToSettle(page as unknown as DrivablePageMulti, { maxMs: 12_000 });

    const { fields, failures } = await observeAllFramesDetailed(
      page as unknown as DrivablePageMulti,
    );
    base.fieldsSeen = fields.length;
    base.frameFailures = failures.length;

    if (fields.length === 0) {
      base.outcome = 'NO_FIELDS_AT_ALL';
      base.detail =
        failures.length > 0 ? `frames failed: ${failures.length}` : 'page had no inputs';
      return base;
    }

    const choice = chooseEmailField(fields);
    if (!choice.chosen) {
      base.outcome = 'NO_EMAIL_FIELD';
      base.detail = `${fields.length} fields, none scored as email`;
      return base;
    }

    base.outcome = 'LOCATED';
    base.score = choice.chosen.score;
    base.detail = `${choice.chosen.field.type || choice.chosen.field.tag}/${choice.chosen.field.name || '(unnamed)'}`;
    return base;
  } finally {
    await page.close().catch(() => {});
    await context.close().catch(() => {});
  }
}

/**
 * A run that cannot reach the open internet honestly must not report coverage.
 *
 * A challenged egress does not surface as an error: it returns well-formed 403
 * interstitials that this script records as legitimate `CHALLENGE_ON_LOAD`
 * outcomes, indistinguishable from a real publisher defence. That is exactly
 * how a whole corpus of false negatives was once produced and believed.
 */
async function assertCleanEgress(): Promise<void> {
  const controls = ['https://example.com/', 'https://www.iana.org/domains/reserved'];
  for (const url of controls) {
    // A thrown fetch counts as challenged: an egress that cannot complete the
    // request is no more trustworthy than one that is served an interstitial.
    let challenged: boolean;
    try {
      const r = await fetch(url, { redirect: 'follow' });
      const body = await r.text();
      challenged =
        r.status === 403 || /just a moment|cf-browser-verification|challenge-platform/i.test(body);
    } catch {
      challenged = true;
    }
    if (challenged) {
      console.error(
        `EGRESS PREFLIGHT FAILED on ${url}.\n` +
          'This host cannot reach the open internet cleanly, so every result would be\n' +
          "a false negative wearing a publisher's name. Run this from the worker.",
      );
      process.exit(2);
    }
  }
  console.log('egress preflight: clean\n');
}

(async () => {
  await assertCleanEgress();
  const catalog = loadCatalog();
  console.log(`corpus: ${catalog.length} publications, locate-only, nothing submitted\n`);

  const browser = await chromium.launch({ headless: true });
  const rows: Row[] = [];
  let done = 0;

  const queue = [...catalog];
  const workers = Array.from({ length: CONCURRENCY }, async () => {
    for (;;) {
      const entry = queue.shift();
      if (!entry) return;
      let row: Row;
      try {
        row = await measureOne(browser, entry);
      } catch (err) {
        row = {
          domain: entry.domain,
          name: entry.name,
          signupUrl: entry.signup_url,
          paid: Boolean(entry.paid),
          status: null,
          outcome: 'NAV_FAILED',
          score: null,
          fieldsSeen: 0,
          frameFailures: 0,
          detail: (err instanceof Error ? err.message : String(err)).slice(0, 120),
        };
      }
      rows.push(row);
      done += 1;
      if (done % 20 === 0) console.log(`  ...${done}/${catalog.length}`);
    }
  });
  await Promise.all(workers);
  await browser.close();

  writeFileSync(OUT, rows.map((r) => JSON.stringify(r)).join('\n'));

  const by = (o: string) => rows.filter((r) => r.outcome === o);
  const paid = rows.filter((r) => r.paid);
  console.log(`\n${'='.repeat(72)}`);
  console.log(`LOCATE MEASUREMENT — ${rows.length} publications, production egress, real Chromium`);
  console.log('='.repeat(72));
  for (const o of [
    'LOCATED',
    'NO_EMAIL_FIELD',
    'NO_FIELDS_AT_ALL',
    'CHALLENGE_ON_LOAD',
    'NAV_FAILED',
  ]) {
    const n = by(o).length;
    console.log(
      `  ${o.padEnd(20)} ${String(n).padStart(4)}   ${((n / rows.length) * 100).toFixed(1)}%`,
    );
  }
  console.log(
    `\n  (of which paid publications: ${paid.length}; a paywall is a real refusal, not a solver gap)`,
  );
  console.log(`\n  results: ${OUT}`);
})().catch((e) => {
  console.error('RUN FAILED', e);
  process.exit(1);
});
