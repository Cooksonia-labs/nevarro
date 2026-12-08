/**
 * Re-sample: does the fixed rung-2 client actually get accepted?
 *
 * The first sample posted with seven headers and a zero-second form fill and
 * produced 4 accepted / 1 rejected / 2 challenged / 3 unclear — and no
 * confirmation mail. Only one of those ten ever promised mail, so the result was
 * 0/1, not 0/10, and it settled nothing.
 *
 * This one is built to settle something:
 *
 * - It runs through `SignupSession` + `form-extract`, the code that will
 *   actually execute in production. A measurement of a different client is a
 *   measurement of nothing — proven earlier on this project when a python feed
 *   probe recovered 4 of 15 and the node client, which is what production uses,
 *   recovered 0.
 * - Every publication is on a platform that **sends mail on signup** (Substack
 *   welcome, ConvertKit/Kit, Buttondown double opt-in), so silence is a signal
 *   rather than the expected behaviour of a single opt-in list.
 * - One publication posts to the **bare** probe address as a control. If mail
 *   arrives there and nowhere else, Cloudflare is not honouring the `+tag` and
 *   the mailbox is lying about the other eight.
 *
 * Rules: robots.txt honoured before the GET, one POST per publication ever, a
 * long gap between publications, honest identification, nothing submitted twice.
 *
 * Run: pnpm --filter @nevarro/api exec tsx scripts/submit-sample-2.ts --live
 */

import { readFileSync, writeFileSync } from 'node:fs';

import {
  buildPayload,
  classifyResponse,
  extractForms,
  pickSignupForm,
} from '../src/services/signup/form-extract.js';
import { SIGNUP_USER_AGENT, SignupSession } from '../src/services/signup/http-session.js';

const PROBE_BASE = 'probe-signup';
const PROBE_DOMAIN = 'in.nevarroapp.com';
const BETWEEN_SITES_MS = 30_000;
const OUT = new URL('../../../services/search/data/submit_sample_2.json', import.meta.url);

interface Target {
  domain: string;
  signupUrl: string;
  platform: string;
  /** The control posts to the bare address, proving the +tag is what carries. */
  bareAddress?: boolean;
}

/**
 * `signup_url` comes from the catalog, never from the domain.
 *
 * A row's `domain` is its id and display name, which is frequently not where the
 * newsletter lives — `importai.net` publishes at `importai.substack.com`. An
 * earlier draft of this script built `https://{domain}` and found no form on
 * three of nine, which is the identical mistake #448 fixed in the search service.
 */
const FINGERPRINT = JSON.parse(
  readFileSync(
    new URL('../../../services/search/data/signup_fingerprint.json', import.meta.url),
    'utf8',
  ),
) as { rows: Array<{ domain: string; signupUrl: string }> };

function catalogSignupUrl(domain: string): string {
  const row = FINGERPRINT.rows.find((r) => r.domain === domain);
  if (!row?.signupUrl) throw new Error(`no signup_url in catalog for ${domain}`);
  return row.signupUrl;
}

const TARGET_SPEC: Array<[string, string, boolean?]> = [
  ['importai.net', 'substack', true],
  ['whyisthisinteresting.substack.com', 'substack'],
  ['filtercoffee.substack.com', 'substack'],
  ['thecontinent.org', 'substack'],
  ['austinkleon.com', 'substack'],
  ['trapital.co', 'convertkit'],
  ['deconstructoroffun.com', 'convertkit (kit.com)'],
  ['sahilbloom.com', 'convertkit'],
  ['devopsish.com', 'buttondown'],
];

const TARGETS: Target[] = TARGET_SPEC.map(([domain, platform, bare]) => ({
  domain,
  platform,
  signupUrl: catalogSignupUrl(domain),
  ...(bare ? { bareAddress: true } : {}),
}));

/** A slug that survives an email local-part and still identifies the publication. */
function slugFor(domain: string): string {
  return domain.replace(/\.(com|net|org|co|dev|email|io)$/, '').replace(/[^a-z0-9]+/gi, '-');
}

function addressFor(t: Target): string {
  return t.bareAddress
    ? `${PROBE_BASE}@${PROBE_DOMAIN}`
    : `${PROBE_BASE}+${slugFor(t.domain)}@${PROBE_DOMAIN}`;
}

/**
 * Minimal robots check. Deliberately conservative: any Disallow matching our
 * path under `*` or our own agent blocks the fetch.
 */
async function robotsAllows(url: string): Promise<boolean> {
  const u = new URL(url);
  try {
    const res = await fetch(`${u.protocol}//${u.host}/robots.txt`, {
      headers: { 'User-Agent': SIGNUP_USER_AGENT },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return true; // absent robots is permission by convention
    const text = await res.text();
    let applies = false;
    for (const raw of text.split('\n')) {
      const line = raw.split('#')[0]?.trim() ?? '';
      const [k, ...rest] = line.split(':');
      const key = (k ?? '').trim().toLowerCase();
      const val = rest.join(':').trim();
      if (key === 'user-agent') {
        applies = val === '*' || SIGNUP_USER_AGENT.toLowerCase().includes(val.toLowerCase());
      } else if (key === 'disallow' && applies && val) {
        if (u.pathname.startsWith(val)) return false;
      }
    }
    return true;
  } catch {
    return true;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function runOne(t: Target, live: boolean) {
  const email = addressFor(t);
  const out: Record<string, unknown> = {
    domain: t.domain,
    platform: t.platform,
    probeAddress: email,
    isControl: Boolean(t.bareAddress),
  };

  if (!(await robotsAllows(t.signupUrl))) {
    out.outcome = 'ROBOTS_DISALLOWED';
    return out;
  }

  const session = new SignupSession({ dwellMs: 4_000 });
  let page;
  try {
    page = await session.get(t.signupUrl);
  } catch (err) {
    out.outcome = 'GET_FAILED';
    out.error = (err as Error).message.slice(0, 120);
    return out;
  }
  out.getStatus = page.status;

  const form = pickSignupForm(extractForms(page.body, page.finalUrl));
  if (!form) {
    out.outcome = 'NO_FORM';
    return out;
  }
  const { fields, honeypots, emailField } = buildPayload(form, email);
  Object.assign(out, {
    action: form.action,
    method: form.method,
    fieldsCarried: Object.keys(fields).length,
    emailField,
    honeypotsLeftEmpty: honeypots,
    cookiesFromGet: session.jar.size,
  });

  if (!live) {
    out.outcome = 'DRY_RUN';
    out.payloadKeys = Object.keys(fields).sort();
    return out;
  }
  if (form.method !== 'post') {
    out.outcome = 'SKIPPED_NON_POST';
    return out;
  }

  // The gap a person spends reading a form. MC4WP and Gravity Forms score this.
  await session.dwell();

  try {
    const res = await session.postForm(form.action, fields, page.finalUrl);
    out.status = res.status;
    out.finalUrl = res.finalUrl;
    out.outcome = classifyResponse({
      status: res.status,
      body: res.body,
      finalUrl: res.finalUrl,
      emailFieldName: emailField,
    });
    out.responseBytes = res.body.length;
    out.snippet = res.body
      .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 260);
  } catch (err) {
    out.outcome = 'POST_FAILED';
    out.error = (err as Error).message.slice(0, 120);
  }
  return out;
}

async function main() {
  const live = process.argv.includes('--live');
  console.log(live ? 'LIVE — real signups\n' : 'DRY RUN — nothing submitted\n');

  const rows: Array<Record<string, unknown>> = [];
  for (const [i, t] of TARGETS.entries()) {
    if (i > 0 && live) await sleep(BETWEEN_SITES_MS);
    const r = await runOne(t, live);
    rows.push(r);
    const extra =
      r.honeypotsLeftEmpty && (r.honeypotsLeftEmpty as string[]).length
        ? `  honeypots=${JSON.stringify(r.honeypotsLeftEmpty)}`
        : '';
    console.log(
      `  [${i + 1}/${TARGETS.length}] ${t.domain.padEnd(34)} ${String(t.platform).padEnd(22)} ` +
        `${String(r.outcome).padEnd(20)} fields=${r.fieldsCarried ?? '-'}${r.isControl ? '  [CONTROL: bare address]' : ''}${extra}`,
    );
  }

  writeFileSync(
    OUT,
    JSON.stringify(
      {
        measuredAt: new Date().toISOString(),
        live,
        client: 'apps/api SignupSession + form-extract — the production rung-2 path',
        userAgent: SIGNUP_USER_AGENT,
        probeScheme: `${PROBE_BASE}+<slug>@${PROBE_DOMAIN}, with one bare-address control`,
        boundary:
          'Probe mail validates a recipe. It is never fanned out and never becomes any reader copy of an edition.',
        caveat:
          'A response class is not list membership. Only mail arriving at the probe address proves a signup worked.',
        rows,
      },
      null,
      2,
    ) + '\n',
  );

  const counts: Record<string, number> = {};
  for (const r of rows) counts[String(r.outcome)] = (counts[String(r.outcome)] ?? 0) + 1;
  console.log(`\nwrote ${OUT.pathname}`);
  for (const [k, v] of Object.entries(counts).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${k.padEnd(22)} ${v}`);
  }
  console.log('\nAddresses to look for in the mailbox:');
  for (const t of TARGETS) console.log(`  ${addressFor(t)}${t.bareAddress ? '   <- CONTROL' : ''}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
