/**
 * The signup ladder: try the cheapest thing that works, record which one did.
 *
 * Every publication lands on a rung. There is no unreachable tier — the floor is
 * a page opening for the reader with their alias ready and a box to tick.
 *
 *   1  platform API      derivable no-auth endpoint (Substack, Ghost)
 *   2  server-side POST  read the form, carry hidden fields, submit
 *   3  real browser      Chromium: real TLS, real HTTP/2, real JS, real timing
 *   4  assisted          a person ticks a box; we pre-fill and auto-confirm
 *   5  assisted + paid   same, with the price stated up front
 *
 * ## Why escalation is the shape, rather than per-platform handlers
 *
 * A handler serves the publications already known to be on that platform. The
 * ladder serves any publication whose form it can read — including the ones the
 * crawler finds next week, on a platform nobody has named. Measured: handlers
 * today reach 73 of 237 rows (30.8%); form-postable reaches 160.
 *
 * ## Why it escalates on evidence rather than guessing up front
 *
 * Rung 2 was measured against nine publications with the client fully fixed —
 * session, `Origin`, `Accept-Language`, realistic dwell. Four clean acceptances,
 * and **all five Substacks returned 403** to the form action their own page
 * supplies. Rung 3 against a fresh Substack returned ACCEPTED in 11 seconds,
 * landing on a URL carrying `just_signed_up=true` and our own probe address. The
 * cheap rung is right most of the time and wrong in a way only trying reveals.
 *
 * ## The cost that makes the cache matter
 *
 * Rung 3 is ~300MB of Chromium and ~11s. Paying that per *user* would be absurd;
 * paying it once per *publication* is nothing. The first reader to reach a
 * publication pays discovery, everyone after replays a stored recipe.
 */

import type { Outcome } from './form-extract.js';
import { buildPayload, classifyResponse, extractForms, pickSignupForm } from './form-extract.js';
import { SignupSession } from './http-session.js';
import { signupWithBrowser, type BrowserSignupDeps } from './browser-signup.js';

export type Rung = 1 | 2 | 3 | 4 | 5;

export interface LadderAttempt {
  rung: Rung;
  outcome:
    | Outcome
    | 'NO_FORM'
    | 'NO_SUBMIT_CONTROL'
    | 'BROWSER_ERROR'
    | 'CHALLENGE_ON_LOAD'
    | 'ERROR';
  detail?: string;
}

export interface LadderResult {
  /** The rung that produced acceptance, or 4/5 when a person must finish it. */
  rung: Rung;
  accepted: boolean;
  /** Every rung tried, in order — the audit trail for why we ended up here. */
  attempts: LadderAttempt[];
  /** What a stored recipe would need to replay this. Null when nothing worked. */
  recipe: {
    engine: 'http/1' | 'browser/1';
    action: string;
    method: 'get' | 'post';
    emailField: string;
    hiddenFields: string[];
    successSignal: { landingUrlPattern?: string };
  } | null;
  /** Set when the reader has to finish it themselves. */
  assisted: { signupUrl: string; reason: string; paid: boolean } | null;
}

export interface LadderInput {
  signupUrl: string;
  email: string;
  /** Publication charges money — decides rung 5 vs rung 4 for the handoff. */
  paid?: boolean;
  /** Skip the browser rung (it is slow and heavy) when the caller cannot wait. */
  skipBrowser?: boolean;
}

export interface LadderDeps extends BrowserSignupDeps {
  makeSession?: () => SignupSession;
  /** Injected so tests never sleep. */
  sleep?: (ms: number) => Promise<void>;
}

/** Outcomes that mean "this rung answered; stop climbing". */
function isAcceptance(outcome: LadderAttempt['outcome']): boolean {
  return outcome === 'ACCEPTED';
}

/**
 * Outcomes where a *person* is the remedy, so climbing further is pointless.
 * A CAPTCHA is not solved by a heavier client — it is a request for a human.
 */
function needsHuman(outcome: LadderAttempt['outcome']): boolean {
  return outcome === 'CAPTCHA_ON_SUBMIT' || outcome === 'CHALLENGE_ON_LOAD';
}

async function tryHttpRung(
  deps: LadderDeps,
  input: LadderInput,
): Promise<{ attempt: LadderAttempt; recipe: LadderResult['recipe'] }> {
  const session =
    deps.makeSession?.() ?? new SignupSession(deps.sleep ? { sleep: deps.sleep } : {});
  try {
    const page = await session.get(input.signupUrl);
    const form = pickSignupForm(extractForms(page.body, page.finalUrl));
    if (!form) return { attempt: { rung: 2, outcome: 'NO_FORM' }, recipe: null };

    const { fields, emailField } = buildPayload(form, input.email);
    if (!emailField) return { attempt: { rung: 2, outcome: 'NO_FORM' }, recipe: null };
    if (form.method !== 'post') {
      return {
        attempt: { rung: 2, outcome: 'NO_SUBMIT_CONTROL', detail: 'form is GET' },
        recipe: null,
      };
    }

    // The gap a person spends reading a form. MC4WP compares submit time against
    // its own `_mc4wp_timestamp` and silently rejects a sub-second submission
    // while returning 200.
    await session.dwell();

    const res = await session.postForm(form.action, fields, page.finalUrl);
    const outcome = classifyResponse({
      status: res.status,
      body: res.body,
      finalUrl: res.finalUrl,
      emailFieldName: emailField,
    });
    return {
      attempt: { rung: 2, outcome, detail: `status=${res.status}` },
      recipe: isAcceptance(outcome)
        ? {
            engine: 'http/1',
            action: form.action,
            method: 'post',
            emailField,
            hiddenFields: Object.keys(fields).filter((k) => k !== emailField),
            successSignal: { landingUrlPattern: new URL(res.finalUrl).pathname },
          }
        : null,
    };
  } catch (err) {
    return {
      attempt: { rung: 2, outcome: 'ERROR', detail: (err as Error).message.slice(0, 160) },
      recipe: null,
    };
  }
}

async function tryBrowserRung(
  deps: LadderDeps,
  input: LadderInput,
): Promise<{ attempt: LadderAttempt; recipe: LadderResult['recipe'] }> {
  const res = await signupWithBrowser(deps, { signupUrl: input.signupUrl, email: input.email });
  return {
    attempt: { rung: 3, outcome: res.outcome, ...(res.error ? { detail: res.error } : {}) },
    recipe:
      res.outcome === 'ACCEPTED' && res.emailSelector
        ? {
            engine: 'browser/1',
            action: input.signupUrl,
            method: 'post',
            emailField: res.emailField ?? '',
            hiddenFields: [],
            successSignal: res.finalUrl
              ? { landingUrlPattern: new URL(res.finalUrl).pathname }
              : {},
          }
        : null,
  };
}

/**
 * Climb until something accepts, or hand it to the reader.
 *
 * Never returns "unsupported": the last rung is always a person, which is a
 * ten-second interaction rather than a dead end.
 */
export async function runLadder(deps: LadderDeps, input: LadderInput): Promise<LadderResult> {
  const attempts: LadderAttempt[] = [];

  const http = await tryHttpRung(deps, input);
  attempts.push(http.attempt);
  if (isAcceptance(http.attempt.outcome)) {
    return { rung: 2, accepted: true, attempts, recipe: http.recipe, assisted: null };
  }

  // A challenge is a request for a human. A heavier client does not answer it,
  // and trying to would be the CAPTCHA-solving this system refuses.
  if (!needsHuman(http.attempt.outcome) && !input.skipBrowser) {
    const browser = await tryBrowserRung(deps, input);
    attempts.push(browser.attempt);
    if (isAcceptance(browser.attempt.outcome)) {
      return { rung: 3, accepted: true, attempts, recipe: browser.recipe, assisted: null };
    }
  }

  const last = attempts[attempts.length - 1];
  const reason = attempts.some((a) => needsHuman(a.outcome))
    ? 'captcha'
    : (last?.outcome ?? 'unknown').toLowerCase();

  return {
    rung: input.paid ? 5 : 4,
    accepted: false,
    attempts,
    recipe: null,
    assisted: { signupUrl: input.signupUrl, reason, paid: Boolean(input.paid) },
  };
}
