/**
 * The universal form solver — the driver.
 *
 * Drives real Chromium over a signup page it has never seen, across every frame
 * in the document, and hands what it observes to the pure scorer in
 * `solve-form.ts`. No heuristics live here; this file's whole job is to see the
 * page accurately and act on the decision.
 *
 * ## Why frame descent is the headline change
 *
 * `attemptSignupOnPage` reads `page.content()`, which returns **the top document
 * only**. beehiiv, ConvertKit and Substack embeds are routinely `<iframe>`d, so
 * a form living inside one is invisible to that call and the run reports
 * `NO_FORM` — a result that reads as "this publisher has no signup form" when
 * the truth is "we did not look where it is". Seventeen beehiiv rows carry the
 * best mail evidence in the catalog and four of four returned `NO_FORM` in a
 * real browser, which is the strongest signal available that this is the bug.
 *
 * So the driver enumerates `page.frames()`, describes candidate fields in each,
 * scores them in one pool, and records which frame won. A field in frame 3 is
 * ranked against a field in frame 0 on the same scale — because "which of these
 * is the subscriber's address field" is one question, not one per frame.
 *
 * ## Why visibility is computed in the browser
 *
 * The honeypot rules need computed layout. jsdom does none: it has no box model,
 * so `getBoundingClientRect()` returns zeros for everything and a CSS-hidden
 * decoy is indistinguishable from a visible field. A honeypot rule evaluated in
 * jsdom therefore **passes vacuously** and reports a safety it does not have —
 * and a filled honeypot returns 200 and looks exactly like success. The
 * observation function below runs inside the page, where the styles are real.
 *
 * ## Page content is data
 *
 * Nothing read from a page is ever treated as an instruction. `looksLikeInstruction`
 * flags a page that appears to be trying and the run continues. The subscribe
 * worker records the flag on the transition it writes (`SubscriptionEvent.reason`)
 * and logs it at warn — see `instructionAnomalyNote`. It changes no branch, halts
 * nothing, and is never fed anywhere that could act on it.
 */

import { assertPublicUrl, NetGuardError } from '../../utils/net-guard.js';
import { guardedChromiumLaunchOptions } from '../../utils/guarded-proxy.js';
import {
  chooseEmailField,
  offSiteActionHost,
  hasHiddenEmailCandidate,
  looksLikeInstruction,
  pickDisclosureTrigger,
  planExtraFills,
  type EmailFieldChoice,
  type FieldObservation,
  type TriggerObservation,
} from './solve-form.js';

const PAGE_TIMEOUT_MS = 30_000;
/** Per-keystroke delay. A person types; a script pastes. */
const TYPE_DELAY_MS = 80;
/**
 * The gap between finishing typing and submitting.
 *
 * MC4WP stamps `_mc4wp_timestamp` when the form renders and compares it to the
 * server's clock on submit; anything under its threshold is discarded **while
 * returning 200**. Akismet scores the same gap. 2.5s clears both and is a
 * plausible human pause, not a stall.
 */
const PRE_SUBMIT_DWELL_MS = 2_500;
const POST_SUBMIT_SETTLE_MS = 3_000;

export type SolveOutcome =
  | 'ACCEPTED'
  | 'REJECTED'
  | 'SILENTLY_SWALLOWED'
  | 'UNCLEAR_200'
  | 'CAPTCHA_ON_SUBMIT'
  | 'CHALLENGE_ON_LOAD'
  /** The publisher answered 4xx/5xx. Their refusal, not our failure to parse. */
  | 'PUBLISHER_REFUSED'
  | 'NO_FORM'
  | 'NO_SUBMIT_CONTROL'
  | 'REQUIRES_UNKNOWN_FIELD'
  | 'BROWSER_ERROR';

export interface SolveResult {
  outcome: SolveOutcome;
  /** The navigation response's HTTP status, when one could be read. */
  status?: number | null;
  /** Which frame the winning field lived in. 0 is the top document. */
  frameIndex: number;
  frameUrl: string | null;
  emailSelector: string | null;
  /** Position of the chosen field, the only handle when it has no name or id. */
  emailDomIndex: number;
  emailFieldName: string | null;
  score: number | null;
  /** The next-best candidate and its score, so a wrong pick is diagnosable. */
  runnerUp: { selector: string; score: number } | null;
  /** Every field rejected before scoring, with the rule that rejected it. */
  rejected: { name: string; rejection: string }[];
  honeypotsLeftEmpty: string[];
  extraFilled: { name: string; why: string }[];
  finalUrl: string | null;
  framesSeen: number;
  fieldsSeen: number;
  /** True when the page looked like it was trying to issue instructions. */
  anomalous: boolean;
  anomalyMatches: string[];
  /**
   * The host the chosen form posts to, when that is a different site from the
   * page it sits on; null when it posts to the page's own site, has no
   * observable destination, or nothing was chosen (F-28). Not a failure on its
   * own — many publishers post straight to their email platform — but it is
   * where a wrong-form submission would otherwise leave no trace.
   */
  formActionOffSiteHost: string | null;
  error?: string;
  /** Captured for the evidence bundle: the publisher's own success signal. */
  successSignal?: string;
  /** Set when a disclosure trigger was clicked to reveal the form. */
  disclosure: { clicked: boolean; control: string | null; revealed: boolean } | null;
  /**
   * How the page settled. A negative recorded against a capped settle is the
   * one result in this system that cannot be trusted at face value: reaching
   * the cap means the field count never held steady, which under machine
   * contention looks exactly like a publisher with no form.
   */
  settle: { settled: boolean; count: number; waitedMs: number };
}

export interface FieldLocator {
  pressSequentially(text: string, opts?: { delay?: number }): Promise<void>;
  click(opts?: { timeout?: number }): Promise<void>;
  fill(value: string): Promise<void>;
}

/** The slice of Playwright's Frame the driver uses. Narrow, so a test can stand one in. */
export interface DrivableFrame {
  url(): string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  evaluate<R>(fn: string | ((arg: any) => R), arg?: unknown): Promise<R>;
  content(): Promise<string>;
  locator(selector: string): FieldLocator & {
    count(): Promise<number>;
    first(): FieldLocator;
    nth(i: number): FieldLocator;
  };
}

export interface DrivablePageMulti extends DrivableFrame {
  goto(url: string, opts?: { waitUntil?: string; timeout?: number }): Promise<unknown>;
  frames(): DrivableFrame[];
  waitForTimeout(ms: number): Promise<void>;
  screenshot?(opts: { path: string; fullPage?: boolean }): Promise<unknown>;
}

/**
 * Runs **inside the page**. Serialized to the browser, so it closes over
 * nothing and uses no TypeScript.
 *
 * Returns one record per candidate field with the browser's own answer to "can
 * a sighted person see and reach this", which is the whole reason this runs here
 * rather than over `page.content()` in jsdom.
 */
/**
 * Runs **inside the page**, and is a STRING on purpose.
 *
 * It used to be a function passed to `evaluate` by reference, which Playwright
 * serializes with `fn.toString()`. That is safe only if nothing has rewritten
 * the function first — and esbuild's `keepNames` (which `tsx` enables, and
 * `tsx` is how this runs in production and in the corpus runner) wraps every
 * function declaration in a `__name(...)` helper. The helper stays in the
 * source that gets stringified; the helper's *definition* does not travel to
 * the browser. Every call then died with `ReferenceError: __name is not
 * defined`.
 *
 * It was invisible because vitest's transform does not add `__name`, so all
 * eleven fixture tests passed while every real page returned zero fields — and
 * `observeAllFrames` swallowed the error, so the run reported `NO_FORM`, which
 * reads as "this publisher has no signup form". Measured on
 * `aidailybrief.beehiiv.com`: 29 inputs on the page, 0 observed.
 *
 * A string cannot be rewritten by any bundler, so this cannot recur. The cost
 * is no type checking inside it, which is the normal trade for in-page code.
 */
export const OBSERVE_FIELDS_SRC = `(() => {
  var out = [];
  var doc = document;

  function invisibleReason(el) {
    var cs = getComputedStyle(el);
    if (cs.display === 'none') return 'display:none';
    if (cs.visibility === 'hidden' || cs.visibility === 'collapse') return \`visibility:\${cs.visibility}\`;
    if (parseFloat(cs.opacity || '1') < 0.05) return \`opacity:\${cs.opacity}\`;
    var r = el.getBoundingClientRect();
    // A zero box is what an ancestor \`display:none\` produces, so this catches
    // stylesheet-driven hiding several rules deep, not just inline style.
    if (r.width < 2 || r.height < 2) return \`zero-size:\${Math.round(r.width)}x\${Math.round(r.height)}\`;
    // Mailchimp's wrapper is \`position:absolute; left:-5000px\`.
    if (r.right <= 0) return \`off-screen-left:\${Math.round(r.left)}\`;
    if (r.bottom <= 0) return \`off-screen-top:\${Math.round(r.top)}\`;
    if (r.left > 20000 || r.top > 50000) return \`off-screen-far:\${Math.round(r.left)},\${Math.round(r.top)}\`;
    // \`clip: rect(0,0,0,0)\` / \`clip-path: inset(100%)\` — the accessible-hide idiom,
    // also used as a trap.
    if (cs.clipPath && cs.clipPath.indexOf('inset(100%') === 0) return 'clip-path:inset(100%)';
    return '';
  }

  function labelText(el) {
    var id = el.getAttribute('id');
    if (id) {
      try {
        var l = doc.querySelector(\`label[for="\${CSS.escape(id)}"]\`);
        if (l && l.textContent) return l.textContent.replace(/\\s+/g, ' ').trim().slice(0, 120);
      } catch {
        /* an id that will not escape is not worth failing the whole page over */
      }
    }
    var wrapping = el.closest('label');
    if (wrapping && wrapping.textContent) {
      return wrapping.textContent.replace(/\\s+/g, ' ').trim().slice(0, 120);
    }
    var al = el.getAttribute('aria-labelledby');
    if (al) {
      var t = doc.getElementById(al);
      if (t && t.textContent) return t.textContent.replace(/\\s+/g, ' ').trim().slice(0, 120);
    }
    return '';
  }

  var SUBMIT_SEL =
    'button[type="submit"], input[type="submit"], button:not([type]), [role="button"]';

  function nearestSubmit(el, scope) {
    var controls = Array.from(scope.querySelectorAll(SUBMIT_SEL));
    if (controls.length === 0) return { text: '', dist: -1 };
    var r = el.getBoundingClientRect();
    var cx = r.left + r.width / 2;
    var cy = r.top + r.height / 2;
    var best = null;
    for (var c of controls) {
      var cr = c.getBoundingClientRect();
      var d = Math.hypot(cr.left + cr.width / 2 - cx, cr.top + cr.height / 2 - cy);
      var text = (
        c.value ||
        c.textContent ||
        c.getAttribute('aria-label') ||
        ''
      )
        .replace(/\\s+/g, ' ')
        .trim()
        .slice(0, 60);
      if (!best || d < best.dist) best = { text, dist: Math.round(d) };
    }
    return best ?? { text: '', dist: -1 };
  }

  var forms = Array.from(doc.querySelectorAll('form'));
  var seen = new Set();
  // Document order over every typeable element in this frame. A React form
  // routinely ships an input with neither name nor id — the value is read from
  // component state, not from the attribute — and such a field is perfectly
  // visible and perfectly fillable. Rejecting it for lack of a selector was a
  // limitation of ours being reported as a fact about the publisher.
  var ordered = Array.from(doc.querySelectorAll('input, textarea, select'));

  // \`getAttribute\`, never \`form.action\`: an input named "action" inside the
  // form replaces that property with the element (F-28).
  function formActionOf(formIndex) {
    if (formIndex < 0) return '';
    try {
      return new URL(forms[formIndex].getAttribute('action') || '', doc.baseURI).href;
    } catch {
      return '';
    }
  }

  function describe(el, formIndex) {
    if (seen.has(el)) return;
    seen.add(el);
    var reason = invisibleReason(el);
    var scope = formIndex >= 0 ? forms[formIndex] : doc;
    var submit = nearestSubmit(el, scope);
    var r = el.getBoundingClientRect();
    var ti = el.getAttribute('tabindex');
    out.push({
      tag: el.tagName.toLowerCase(),
      type: (el.getAttribute('type') || '').toLowerCase(),
      name: el.getAttribute('name') || '',
      id: el.getAttribute('id') || '',
      placeholder: el.getAttribute('placeholder') || '',
      ariaLabel: el.getAttribute('aria-label') || '',
      autocomplete: el.getAttribute('autocomplete') || '',
      tabIndex: ti === null ? 0 : Number(ti),
      required: el.hasAttribute('required') || el.getAttribute('aria-required') === 'true',
      labelText: labelText(el),
      visible: reason === '',
      invisibleReason: reason,
      width: Math.round(r.width),
      height: Math.round(r.height),
      submitDistance: submit.dist,
      submitText: submit.text,
      domIndex: ordered.indexOf(el),
      formIndex,
      formAction: formActionOf(formIndex),
    });
  }

  forms.forEach((form, i) => {
    form.querySelectorAll('input, textarea, select').forEach((el) => describe(el, i));
  });
  // Embeds increasingly ship a bare input with a JS handler and no <form> at
  // all. Skipping those would report NO_FORM on a page that plainly has one.
  doc.querySelectorAll('input, textarea').forEach((el) => {
    if (!el.closest('form')) describe(el, -1);
  });

  return out;
})()`;

/**
 * Try to reveal a hidden signup form by clicking exactly one trigger.
 *
 * Exactly one click per page: clicking several is how a run navigates away,
 * dismisses the thing it just opened, or fires something nobody audited.
 *
 * Never clicks a control whose label suggests purchase, payment, account,
 * delete or unsubscribe. That check lives in `triggerVerdict` and is allowed to
 * override a "Subscribe" match, because "Subscribe for $9/mo" is a purchase
 * button wearing the right word. A false negative costs one publication's
 * coverage; a false positive spends somebody's money.
 */
export async function attemptDisclosure(
  page: DrivablePageMulti,
): Promise<{ clicked: boolean; control: string | null; fields: FieldObservation[] }> {
  const TRIGGER_SEL = 'button, a, [role="button"], input[type="button"], summary';
  const frames = page.frames();
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i]!;
    let raw: TriggerObservation[];
    try {
      raw = await frame.evaluate<TriggerObservation[]>(OBSERVE_TRIGGERS_SRC);
    } catch {
      continue;
    }
    const trigger = pickDisclosureTrigger(raw.map((t) => ({ ...t, frameIndex: i })));
    if (!trigger) continue;

    const label = (trigger.text || trigger.ariaLabel || trigger.title).slice(0, 60);
    try {
      await frame.locator(TRIGGER_SEL).nth(trigger.domIndex).click({ timeout: 5_000 });
    } catch {
      // A control that will not take a click is not worth failing the page over.
      return { clicked: false, control: null, fields: [] };
    }
    // A modal animates in; the field inside it does not exist until it has.
    await waitForFieldsToSettle(page, { maxMs: 6_000, pollMs: 400 });
    return { clicked: true, control: label, fields: await observeAllFrames(page) };
  }
  return { clicked: false, control: null, fields: [] };
}

/**
 * Build a CSS selector for a field, or fall back to its position.
 *
 * Attribute form rather than `#id`, because real ids contain characters that
 * need CSS escaping (`MERGE0-1`, `mce-EMAIL`, dots from templating) and
 * `CSS.escape` is a browser global that does not exist in Node.
 *
 * Returns null when the field has neither — the caller then locates it by
 * `domIndex`. That path exists because a React or Vue signup form commonly
 * renders `<input type="email" placeholder="Your email address">` with no name
 * and no id at all: the value lives in component state. Measured on
 * `aftermath.site` and `bytes.dev`, both of which have exactly one visible,
 * declared email input and were reported NO_FORM purely because we could not
 * name it.
 */
export function selectorFor(f: { id: string; name: string }): string | null {
  if (f.id) return `[id="${f.id.replace(/"/g, '\\"')}"]`;
  if (f.name) return `[name="${f.name.replace(/"/g, '\\"')}"]`;
  return null;
}

/** Every typeable element, in the same document order the observer indexed. */
const TYPEABLE_SELECTOR = 'input, textarea, select';

/** Locate a field by selector when it has one, by position when it does not. */
export function locateField(frame: DrivableFrame, f: FieldObservation): FieldLocator {
  const sel = selectorFor(f);
  if (sel) return frame.locator(sel).first();
  return frame.locator(TYPEABLE_SELECTOR).nth(f.domIndex);
}

/**
 * Candidate disclosure triggers, observed in the page. A string for the same
 * reason `OBSERVE_FIELDS_SRC` is: no bundler can rewrite it, so no `__name`
 * helper can travel to a page that has never heard of it.
 */
export const OBSERVE_TRIGGERS_SRC = `(() => {
  var out = [];
  var sel = 'button, a, [role="button"], input[type="button"], summary';
  var all = Array.from(document.querySelectorAll(sel));
  all.forEach(function (el, i) {
    var cs = getComputedStyle(el);
    var r = el.getBoundingClientRect();
    var visible =
      cs.display !== 'none' &&
      cs.visibility !== 'hidden' &&
      parseFloat(cs.opacity || '1') >= 0.05 &&
      r.width >= 2 && r.height >= 2 &&
      r.right > 0 && r.bottom > 0;
    out.push({
      text: (el.textContent || el.value || '').replace(/\\s+/g, ' ').trim().slice(0, 80),
      ariaLabel: el.getAttribute('aria-label') || '',
      title: el.getAttribute('title') || '',
      visible: visible,
      domIndex: i,
      // A <button> is a control; an <a> is usually navigation, and on a
      // publication's front page most links are articles. The tag is the
      // cheapest signal separating "the subscribe button" from "an article
      // headline that happens to contain the word subscribers".
      tag: el.tagName.toLowerCase(),
      // Does it open something in place, or go somewhere? A link with an
      // in-page href, or none at all, is a disclosure candidate; one pointing
      // at another document is navigation.
      navigates:
        el.tagName.toLowerCase() === 'a' &&
        !!el.getAttribute('href') &&
        el.getAttribute('href').charAt(0) !== '#',
    });
  });
  return out;
})()`;

/**
 * Wait until the page has stopped adding fields, rather than for a fixed time.
 *
 * A fixed `waitForTimeout(2000)` was what contaminated the first dev corpus
 * run. Under three concurrent browsers the machine is slow enough that a
 * JS-rendered page has not mounted anything by then, so the observer read an
 * empty document and the row was recorded `NO_FORM` — which reads as "this
 * publisher has no signup form". Measured on `erictopol.substack.com`: the
 * corpus saw `framesSeen: 1, fieldsSeen: 0`; the same URL read on an idle
 * machine has 22 inputs across the page.
 *
 * That is the worst class of bug this project keeps hitting — a negative
 * result produced by looking too early, indistinguishable from a real one. So
 * the wait is now a function of the page rather than of the clock: poll the
 * field count until it holds steady across two consecutive samples, capped so
 * a page that never settles cannot stall the run.
 *
 * The floor matters too. A page that genuinely has no fields never satisfies
 * "stable and non-zero", so it waits the full cap — correct, because that is
 * exactly the case where being sure is worth the seconds.
 */
export async function waitForFieldsToSettle(
  page: DrivablePageMulti,
  opts: { maxMs?: number; pollMs?: number } = {},
): Promise<{ settled: boolean; count: number; waitedMs: number }> {
  const maxMs = opts.maxMs ?? 12_000;
  const pollMs = opts.pollMs ?? 600;
  const started = Date.now();
  let last = -1;
  let stable = 0;

  while (Date.now() - started < maxMs) {
    await page.waitForTimeout(pollMs);
    let count = 0;
    for (const frame of page.frames()) {
      try {
        count += await frame.evaluate<number>(
          'document.querySelectorAll("input, textarea, select").length',
        );
      } catch {
        /* an opaque frame contributes nothing, same as observeAllFrames */
      }
    }
    if (count > 0 && count === last) {
      stable += 1;
      if (stable >= 2) return { settled: true, count, waitedMs: Date.now() - started };
    } else {
      stable = 0;
      last = count;
    }
  }
  return { settled: false, count: last, waitedMs: Date.now() - started };
}

/** Strip tags and script/style bodies so "visible text" means roughly that. */
export function visibleTextOf(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const URL_SUCCESS =
  /thank|success|confirm|welcome|subscribed|just_signed_up|check-?your-?(e-?mail|inbox)/i;
const TEXT_SUCCESS =
  /(check|confirm).{0,30}(your )?(e-?mail|inbox)|almost (there|done)|thanks? for (subscribing|signing)|you'?re (now )?(subscribed|on the list)|successfully subscribed|one more step|verify your (e-?mail|subscription)/i;
const TEXT_ERROR =
  /(invalid|enter a valid).{0,20}e-?mail|already (subscribed|on the list)|something went wrong|please try again|is required/i;
const REAL_CHALLENGE =
  /(g-recaptcha|recaptcha\/api2\/anchor|hcaptcha|cf-turnstile|turnstile\/v0)[\s\S]{0,400}(challenge|widget|iframe)|please (complete|verify).{0,30}(captcha|human)/i;

export interface OutcomeInput {
  beforeUrl: string;
  afterUrl: string;
  beforeText: string;
  afterText: string;
  afterHtml: string;
  emailFieldName: string | null;
}

/**
 * Decide what the publisher actually said.
 *
 * **Never a status code.** A browser that rendered a page got a 2xx to render
 * it, so status carries no information here — and the existing Substack handler
 * treating 2xx as success is exactly the bug this replaces, one that has never
 * been observed delivering an edition.
 *
 * The signals, in order of how much they prove:
 *   URL change to a thank-you page — the publisher routed us somewhere new
 *   new success text that was not on the page before submitting
 *   new error text likewise
 *   the form still standing with nothing said — a swallow, which is what a
 *   filled honeypot and an MC4WP timestamp rejection both look like
 */
export function readOutcome(i: OutcomeInput): { outcome: SolveOutcome; signal: string } {
  if (REAL_CHALLENGE.test(i.afterHtml.slice(0, 60_000))) {
    return { outcome: 'CAPTCHA_ON_SUBMIT', signal: 'challenge widget present after submit' };
  }
  if (i.afterUrl !== i.beforeUrl && URL_SUCCESS.test(i.afterUrl)) {
    return { outcome: 'ACCEPTED', signal: `landed on ${i.afterUrl}` };
  }
  // Only text that appeared *because* we submitted. A page that already said
  // "thanks for subscribing" in a footer testimonial is not evidence.
  //
  // This used to fall back to the WHOLE after-text whenever it was not longer
  // than the before-text, which handed the pre-existing copy straight to the
  // success matcher — the exact false positive this line exists to prevent.
  // `diffTail` already returns '' when the two are identical, so there is no
  // case that needs the fallback.
  const added = diffTail(i.beforeText, i.afterText);
  const m =
    TEXT_SUCCESS.exec(added) ??
    (i.afterUrl !== i.beforeUrl ? TEXT_SUCCESS.exec(i.afterText) : null);
  if (m) return { outcome: 'ACCEPTED', signal: m[0].slice(0, 160) };
  const e = TEXT_ERROR.exec(added);
  if (e) return { outcome: 'REJECTED', signal: e[0].slice(0, 160) };
  if (i.emailFieldName && i.afterHtml.includes(`name="${i.emailFieldName}"`)) {
    return { outcome: 'SILENTLY_SWALLOWED', signal: 'form still present, nothing said' };
  }
  return { outcome: 'UNCLEAR_200', signal: 'no recognisable signal' };
}

/** Text present after but not before, roughly. Cheap and good enough for a signal. */
function diffTail(before: string, after: string): string {
  if (after.startsWith(before)) return after.slice(before.length);
  // Fall back to the whole thing when the page re-rendered rather than appended.
  const beforeWords = new Set(before.split(' '));
  return after
    .split(' ')
    .filter((w) => !beforeWords.has(w))
    .join(' ');
}

/** Typed submit controls. Unambiguous — an author declared these. */
const TYPED_SUBMIT = 'button[type="submit"], input[type="submit"]';
/**
 * Untyped buttons. A `<button>` with no type defaults to submit *inside a form*,
 * but outside one it is just a button — which is what cookie banners, nav
 * toggles and dismissers are made of.
 */
const UNTYPED_SUBMIT = 'button:not([type]), [role="button"]';

/**
 * Find the control that submits **the form we filled**.
 *
 * Scoped to that form, and that is the whole point. The previous version ran a
 * frame-wide selector and took `.first()`, which is DOM order — so on any page
 * with a consent banner it clicked the banner. Measured on
 * `morningbrew.com/subscribe`: two matches, `[0] <button>Got it</button>` (the
 * cookie notice, outside the form) and `[1] <button type="submit">SUBSCRIBE FOR
 * FREE</button>` (inside it). The run clicked "Got it", no POST was ever issued,
 * the form was still standing afterwards, and the outcome was recorded as
 * SILENTLY_SWALLOWED — a publisher verdict for something the publisher never saw.
 *
 * Typed controls are preferred over untyped ones even within the form, because
 * `button:not([type])` also matches a "clear" or "close" button sitting beside
 * the real one.
 */
export async function findSubmitControl(
  frame: DrivableFrame,
  chosen: FieldObservation,
): Promise<FieldLocator | null> {
  const scopes: string[] =
    chosen.formIndex >= 0
      ? // The form holding the chosen field, addressed positionally — forms
        // rarely carry a usable id and `domIndex` is already how we found the field.
        [`form >> nth=${chosen.formIndex}`]
      : [];

  for (const scope of scopes) {
    for (const sel of [TYPED_SUBMIT, UNTYPED_SUBMIT]) {
      const loc = frame.locator(`${scope} >> ${sel}`);
      if ((await loc.count()) > 0) return loc.first();
    }
  }

  // The field lives outside any form (a React handler wired straight to the
  // input). Fall back to frame-wide, but ONLY to a typed submit — an untyped
  // button anywhere on the page is exactly the banner this function exists to
  // stop clicking.
  const typed = frame.locator(TYPED_SUBMIT);
  if ((await typed.count()) > 0) return typed.first();
  return null;
}

export interface SolveInput {
  signupUrl: string;
  email: string;
  /** The reader's real display name. Never a fabricated one. */
  displayName: string;
  /** Locate only: choose a field, take a screenshot, submit nothing. */
  locateOnly?: boolean;
  screenshotPath?: string;
}

const EMPTY: Omit<SolveResult, 'outcome'> = {
  disclosure: null,
  settle: { settled: false, count: 0, waitedMs: 0 },
  emailDomIndex: -1,
  frameIndex: -1,
  frameUrl: null,
  emailSelector: null,
  emailFieldName: null,
  score: null,
  runnerUp: null,
  rejected: [],
  honeypotsLeftEmpty: [],
  extraFilled: [],
  finalUrl: null,
  framesSeen: 0,
  fieldsSeen: 0,
  anomalous: false,
  anomalyMatches: [],
  formActionOffSiteHost: null,
};

export interface FrameFailure {
  frameIndex: number;
  error: string;
}

/** Collect field observations from every frame, tagged with where they came from. */
export async function observeAllFrames(page: DrivablePageMulti): Promise<FieldObservation[]> {
  return (await observeAllFramesDetailed(page)).fields;
}

/** As `observeAllFrames`, but also reports which frames could not be read. */
export async function observeAllFramesDetailed(
  page: DrivablePageMulti,
): Promise<{ fields: FieldObservation[]; failures: FrameFailure[] }> {
  const frames = page.frames();
  const all: FieldObservation[] = [];
  const failures: FrameFailure[] = [];
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i]!;
    let raw: unknown[];
    try {
      raw = await frame.evaluate<unknown[]>(OBSERVE_FIELDS_SRC);
    } catch (err) {
      // A cross-origin frame we cannot script, or one that navigated mid-read.
      // Skipping it is correct — failing the page because one frame is opaque
      // is not, and an ad iframe is opaque on a great many publisher pages.
      //
      // But it is RECORDED. Swallowing it silently is what let a
      // `ReferenceError` in the observer look like "this publisher has no
      // signup form" across the whole corpus: three frames failing and zero
      // fields found is a completely different diagnosis from three frames read
      // cleanly and zero fields found, and the two were indistinguishable.
      const msg = err instanceof Error ? err.message : String(err);
      failures.push({ frameIndex: i, error: (msg.split('\n')[0] ?? msg).slice(0, 160) });
      continue;
    }
    let url = '';
    try {
      url = frame.url();
    } catch {
      /* detached */
    }
    for (const r of raw) {
      all.push({
        ...(r as Omit<FieldObservation, 'frameIndex' | 'frameUrl'>),
        frameIndex: i,
        frameUrl: url,
      });
    }
  }
  return { fields: all, failures };
}

/**
 * Drive one signup page. Separated from browser lifecycle so a test can pass a
 * fake page — the same split `playwright-unsub.js` uses.
 */
export async function solveOnPage(
  page: DrivablePageMulti,
  input: SolveInput,
): Promise<SolveResult> {
  const response = await page.goto(input.signupUrl, {
    waitUntil: 'domcontentloaded',
    timeout: PAGE_TIMEOUT_MS,
  });
  const status = readStatus(response);
  const settle = await waitForFieldsToSettle(page);

  const topHtml = await page.content();
  const beforeText = visibleTextOf(topHtml);

  // Recorded, never acted on. See the header.
  const injection = looksLikeInstruction(beforeText);

  const base = {
    ...EMPTY,
    settle,
    framesSeen: page.frames().length,
    anomalous: injection.flagged,
    anomalyMatches: injection.matched,
    finalUrl: page.url(),
  };

  if (isChallengeHtml(topHtml)) {
    return { ...base, outcome: 'CHALLENGE_ON_LOAD' };
  }

  // A publisher answering 4xx/5xx has refused us, and that is a different fact
  // from "we could not find an email field on their page".
  //
  // `solveOnPage` discarded the navigation response entirely, so every refusal
  // that did not also render a recognisable Cloudflare interstitial was
  // recorded as `NO_FORM`. Measured on the corpus: `bloomberg.com` and
  // `thedefiant.io` both return **403** with no interstitial, and both were
  // filed as our failure rather than their refusal. That is the same
  // miscategorisation this codebase has already made three times in other
  // places, and it inflates the "solver gap" bucket with rows no solver change
  // could ever fix.
  //
  // A status we could not read is not a refusal — `readStatus` returns null and
  // this does nothing, which is the safe direction.
  if (status !== null && status >= 400) {
    return { ...base, outcome: 'PUBLISHER_REFUSED', status };
  }

  const fields = await observeAllFrames(page);
  const choice: EmailFieldChoice = chooseEmailField(fields);
  const withCounts = {
    ...base,
    fieldsSeen: fields.length,
    rejected: choice.rejected.map((r) => ({
      name: r.field.name || r.field.id,
      rejection: r.rejection,
    })),
    honeypotsLeftEmpty: choice.rejected
      .filter((r) => r.rejection.startsWith('honeypot:'))
      .map((r) => r.field.name || r.field.id),
  };

  // Progressive disclosure. Attempted ONLY when nothing was chosen AND
  // something email-shaped is hidden — otherwise this would click a
  // "Subscribe" button on every page that has one, including pages already
  // solved, for no gain and with real risk.
  let disclosure: SolveResult['disclosure'] = null;
  let effective = choice;
  let effectiveFields = fields;
  if (!choice.chosen && hasHiddenEmailCandidate(fields)) {
    const opened = await attemptDisclosure(page);
    if (opened.clicked) {
      const reChoice = chooseEmailField(opened.fields);
      disclosure = { clicked: true, control: opened.control, revealed: Boolean(reChoice.chosen) };
      if (reChoice.chosen) {
        effective = reChoice;
        effectiveFields = opened.fields;
      }
    }
  }

  if (!effective.chosen) return { ...withCounts, disclosure, outcome: 'NO_FORM' };

  const chosen = effective.chosen.field;
  // May be null — a field with neither name nor id is located by position
  // instead. Bailing here was what reported `aftermath.site` and `bytes.dev`
  // as NO_FORM when each has exactly one visible, declared email input.
  const selector = selectorFor(chosen);
  if (!selector && chosen.domIndex < 0) return { ...withCounts, outcome: 'NO_FORM' };

  const frame = page.frames()[chosen.frameIndex];
  if (!frame) return { ...withCounts, outcome: 'NO_FORM' };

  const located = {
    ...withCounts,
    disclosure,
    frameIndex: chosen.frameIndex,
    frameUrl: chosen.frameUrl,
    emailSelector: selector,
    emailDomIndex: chosen.domIndex,
    // Falls back through id, then placeholder, then a positional label — a
    // field with no name still needs something a log line can identify.
    emailFieldName:
      chosen.name || chosen.id || chosen.placeholder || `(unnamed #${chosen.domIndex})`,
    score: effective.chosen.score,
    formActionOffSiteHost: offSiteActionHost(chosen),
    runnerUp: effective.runnerUp
      ? {
          selector: selectorFor(effective.runnerUp.field) ?? '(unselectable)',
          score: effective.runnerUp.score,
        }
      : null,
  };

  if (input.screenshotPath && page.screenshot) {
    await page.screenshot({ path: input.screenshotPath, fullPage: false }).catch(() => undefined);
  }

  // Locate-only stops here: a field was found, nothing was sent, no publisher
  // was contacted. That is the `located` band and it is free.
  if (input.locateOnly) return { ...located, outcome: 'ACCEPTED' };

  // Required fields we have nothing honest to put in. Reported rather than
  // guessed — inventing a company name or a phone number to get past a form is
  // the fabrication this system refuses.
  const sameForm = effectiveFields.filter(
    (f) => f.frameIndex === chosen.frameIndex && f.formIndex === chosen.formIndex,
  );
  const extras = planExtraFills(sameForm, chosen, input.displayName);
  if (extras.unfillable.length > 0) {
    return {
      ...located,
      outcome: 'REQUIRES_UNKNOWN_FIELD',
      error: extras.unfillable.map((f) => f.name || f.id).join(','),
    };
  }

  await locateField(frame, chosen).pressSequentially(input.email, { delay: TYPE_DELAY_MS });
  for (const fill of extras.fills) {
    await locateField(frame, fill.field).fill(fill.value);
  }

  // The MC4WP gap. Typing already took ~2s at 80ms/char for a real address;
  // this is the deliberate pause on top.
  await page.waitForTimeout(PRE_SUBMIT_DWELL_MS);

  const submit = await findSubmitControl(frame, chosen);
  if (!submit) {
    return { ...located, outcome: 'NO_SUBMIT_CONTROL', extraFilled: fillNames(extras.fills) };
  }
  await submit.click({ timeout: PAGE_TIMEOUT_MS });
  await page.waitForTimeout(POST_SUBMIT_SETTLE_MS);

  // Read the frame that was submitted, not just the top document: an iframed
  // embed navigates itself and the top URL never changes.
  const afterHtml = await safeContent(frame, page);
  const verdict = readOutcome({
    beforeUrl: input.signupUrl,
    afterUrl: page.url(),
    beforeText,
    afterText: visibleTextOf(afterHtml),
    afterHtml,
    emailFieldName: chosen.name,
  });

  return {
    ...located,
    outcome: verdict.outcome,
    successSignal: verdict.signal,
    finalUrl: page.url(),
    extraFilled: fillNames(extras.fills),
  };
}

function fillNames(
  fills: { field: FieldObservation; why: string }[],
): { name: string; why: string }[] {
  return fills.map((f) => ({ name: f.field.name || f.field.id, why: f.why }));
}

async function safeContent(frame: DrivableFrame, page: DrivablePageMulti): Promise<string> {
  try {
    return await frame.content();
  } catch {
    return await page.content().catch(() => '');
  }
}

/**
 * The HTTP status of a navigation response, or null when it cannot be read.
 *
 * `DrivablePageMulti.goto` is typed `Promise<unknown>` so the interface stays
 * satisfiable by the test doubles, which return nothing. Null means "no
 * opinion" and callers must treat it as such — never as success.
 */
export function readStatus(response: unknown): number | null {
  const fn = (response as { status?: () => number } | null)?.status;
  if (typeof fn !== 'function') return null;
  try {
    const n = fn.call(response);
    return typeof n === 'number' && Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

export function isChallengeHtml(html: string): boolean {
  const head = html.slice(0, 6000);
  return (
    /<title>[^<]*just a moment/i.test(head) ||
    // The `__cf_chl` / `cf-browser-verification` markers alone. The previous
    // version also required `!/<form/i.test(html)` — and a Cloudflare
    // interstitial *contains a form*, which is how it posts the challenge
    // answer back. So the clause meant to avoid false positives defeated the
    // rule on the exact pages it was written for.
    //
    // Measured: `thepourover.org` returns 403 with `__cf_chl` in the head and a
    // `<form>` in the body. It was classified `NO_FORM` — a publisher's
    // challenge recorded as our failure to find a field.
    /__cf_chl|cf-browser-verification/i.test(head)
  );
}

export interface SolveDeps {
  launchBrowser?: () => Promise<{
    newPage(): Promise<DrivablePageMulti & { setDefaultTimeout?(ms: number): void }>;
    close(): Promise<void>;
  }>;
  lookup?: unknown;
}

/**
 * Lazily import Playwright so the API process never loads it.
 *
 * **No `userAgent` option.** Headless Chromium identifies itself as
 * `HeadlessChrome` and it stays that way. Stripping it to look like desktop
 * Chrome would be the disguise this system refuses; a publisher blocking
 * headless browsers is them answering, and that answer is respected.
 */
async function launchChromium(): Promise<{
  newPage(): Promise<DrivablePageMulti>;
  close(): Promise<void>;
}> {
  const { chromium } = await import('playwright');
  return chromium.launch(await guardedChromiumLaunchOptions()) as never;
}

export async function solveSignupForm(deps: SolveDeps, input: SolveInput): Promise<SolveResult> {
  const fail = (error: string): SolveResult => ({ ...EMPTY, outcome: 'BROWSER_ERROR', error });

  try {
    await assertPublicUrl(
      new URL(input.signupUrl),
      deps.lookup ? ({ lookup: deps.lookup } as never) : {},
    );
  } catch (err) {
    return fail(err instanceof NetGuardError ? `guard:${err.message}` : 'bad_url');
  }

  const launch = deps.launchBrowser ?? launchChromium;
  let browser: { newPage(): Promise<DrivablePageMulti>; close(): Promise<void> } | null = null;
  try {
    browser = await launch();
    const page = await browser.newPage();
    (page as { setDefaultTimeout?(ms: number): void }).setDefaultTimeout?.(PAGE_TIMEOUT_MS);
    return await solveOnPage(page, input);
  } catch (err) {
    return fail(err instanceof Error ? err.message.slice(0, 200) : 'browser_error');
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}
