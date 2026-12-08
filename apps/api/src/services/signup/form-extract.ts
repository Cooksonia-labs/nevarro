/**
 * Read a publisher's signup form, build the payload a browser would send, and
 * judge what came back.
 *
 * This is a **transcription** of logic already proven against live sites in
 * `services/search/scripts/submit_sample.py`, not a fresh implementation. Two
 * bugs were found the expensive way there and both are encoded here as rules:
 *
 * 1. **Do not fill the decoy.** Mailchimp's embed ships `b_name` / `b_email`,
 *    both `tabindex="-1"`, both *before* the real `MERGE0` — and `b_email` is
 *    `type="email"`. "Take the first type=email input" fills the trap and the
 *    publisher bins the signup **while returning an ordinary 200**. That failure
 *    is invisible from the response, which is why it is a rule and a test rather
 *    than something to notice later in the numbers.
 * 2. **Do not judge a page by keyword.** The first classifier called a
 *    successful beehiiv signup REJECTED because a Sentry config in the page
 *    contained `subscribe_error_message`, and called a successful double opt-in
 *    a CAPTCHA because the word appeared in vendor JS. Success is read from the
 *    landing URL first and from *visible* text second, never from script bodies.
 *
 * Using jsdom rather than a flat tag scanner buys one thing the Python version
 * could not do: **ancestor visibility**. Mailchimp hides its trap by wrapping it
 * in `position:absolute; left:-5000px`, so the inputs themselves look ordinary.
 */

import { JSDOM } from 'jsdom';

export interface FormField {
  tag: string;
  type: string;
  name: string;
  id: string;
  value: string;
  placeholder: string;
  checked: boolean;
  tabindex: string;
  ariaHidden: string;
  autocomplete: string;
  /** Inline style on the field or any ancestor inside the form. */
  hiddenByStyle: boolean;
}

export interface ExtractedForm {
  action: string;
  method: 'get' | 'post';
  fields: FormField[];
}

export type Outcome =
  | 'ACCEPTED'
  | 'REJECTED'
  | 'SILENTLY_SWALLOWED'
  | 'CAPTCHA_ON_SUBMIT'
  | 'UNCLEAR_200';

/** Names real signup forms use, most specific first. Beats any fuzzy match. */
const EMAIL_NAMES = new Set([
  'email_address',
  'merge0',
  'email',
  'e-mail',
  'mail',
  'user_email',
  'subscriber_email',
]);

const HONEYPOT_HINT = /honeypot|hp_|_hp|bot[-_]?field|leave.?blank|url_check/i;
const EMAILISH = /email|e-mail/i;

/** Off-canvas positioning is how a decoy hides while staying "visible" to code. */
const OFFSCREEN = /display:\s*none|visibility:\s*hidden|left:\s*-\d{3,}|top:\s*-\d{3,}/i;

function styleHidden(el: Element | null, stopAt: Element): boolean {
  for (
    let node: Element | null = el;
    node && node !== stopAt.parentElement;
    node = node.parentElement
  ) {
    const style = node.getAttribute('style');
    if (style && OFFSCREEN.test(style)) return true;
  }
  return false;
}

export function extractForms(html: string, baseUrl: string): ExtractedForm[] {
  const dom = new JSDOM(html, { url: baseUrl });
  const out: ExtractedForm[] = [];
  const formEls = Array.from(dom.window.document.querySelectorAll('form')) as HTMLFormElement[];
  for (const form of formEls) {
    const fields: FormField[] = [];
    const controls = Array.from(form.querySelectorAll('input, select, textarea')) as Element[];
    for (const el of controls) {
      fields.push({
        tag: el.tagName.toLowerCase(),
        type: (el.getAttribute('type') ?? 'text').toLowerCase(),
        name: el.getAttribute('name') ?? '',
        id: el.getAttribute('id') ?? '',
        value: el.getAttribute('value') ?? '',
        placeholder: el.getAttribute('placeholder') ?? '',
        checked: el.hasAttribute('checked'),
        tabindex: el.getAttribute('tabindex') ?? '',
        ariaHidden: el.getAttribute('aria-hidden') ?? '',
        autocomplete: el.getAttribute('autocomplete') ?? '',
        hiddenByStyle: styleHidden(el, form),
      });
    }
    const rawAction = form.getAttribute('action') ?? '';
    out.push({
      action: rawAction ? new URL(rawAction, baseUrl).toString() : baseUrl,
      method: (form.getAttribute('method') ?? 'get').toLowerCase() === 'post' ? 'post' : 'get',
      fields,
    });
  }
  return out;
}

/**
 * A decoy the real user never sees, which must be submitted empty.
 *
 * `tabindex="-1"` is the strongest tell: a field removed from the tab order
 * cannot be reached by a keyboard user, so a value in it did not come from a
 * human.
 */
export function isHoneypot(f: FormField): boolean {
  const blob = `${f.name} ${f.id}`;
  if (HONEYPOT_HINT.test(blob)) return true;
  if (f.tabindex.trim() === '-1') return true;
  if (/^b_[a-z]/i.test(f.name)) return true; // mailchimp bot-trap convention
  // Gravity Forms hides its trap behind autocomplete="new-password" on a bare
  // text input. A newsletter signup form has no password field.
  if (f.type === 'text' && f.autocomplete.toLowerCase() === 'new-password') return true;
  if (f.ariaHidden.toLowerCase() === 'true') return true;
  return f.hiddenByStyle && f.type !== 'hidden';
}

export function isEmailField(f: FormField): boolean {
  if (isHoneypot(f)) return false;
  if (f.type === 'email') return true;
  if (f.tag !== 'input') return false;
  if (f.type !== 'text' && f.type !== '') return false;
  return EMAILISH.test(`${f.name} ${f.id} ${f.placeholder}`);
}

/** Choose the field a human would type into, never a decoy. */
export function pickEmailField(fields: FormField[]): FormField | null {
  const live = fields.filter((f) => f.name && !isHoneypot(f));
  const exact = live.filter((f) => EMAIL_NAMES.has(f.name.toLowerCase()));
  if (exact.length > 0) return exact.find((f) => f.type === 'email') ?? exact[0] ?? null;
  const typed = live.filter((f) => f.type === 'email');
  if (typed.length > 0) return typed[0] ?? null;
  return live.find(isEmailField) ?? null;
}

export interface BuiltPayload {
  fields: Record<string, string>;
  honeypots: string[];
  emailField: string | null;
}

/**
 * Carry every field verbatim; fill only the email.
 *
 * Carrying verbatim is what keeps decoys empty **by construction** rather than
 * by detection — a decoy ships with an empty value and is forwarded empty even
 * when `isHoneypot` fails to spot it. Detection only improves the reporting.
 */
export function buildPayload(form: ExtractedForm, email: string): BuiltPayload {
  const fields: Record<string, string> = {};
  const honeypots: string[] = [];
  for (const f of form.fields) {
    if (!f.name) continue;
    if (['submit', 'button', 'image', 'reset', 'file'].includes(f.type)) continue;
    // A browser does not submit an unchecked box either.
    if ((f.type === 'checkbox' || f.type === 'radio') && !f.checked) continue;
    if (isHoneypot(f)) honeypots.push(f.name);
    fields[f.name] = f.value;
  }
  const chosen = pickEmailField(form.fields);
  if (chosen) fields[chosen.name] = email;
  return { fields, honeypots, emailField: chosen?.name ?? null };
}

/** Pick the form on a page most likely to be the newsletter signup. */
export function pickSignupForm(forms: ExtractedForm[]): ExtractedForm | null {
  const withEmail = forms.filter((f) => f.fields.some(isEmailField));
  if (withEmail.length === 0) return null;
  // Prefer a POST form; among those, the one carrying the most machinery, which
  // is the real integration rather than a header search box.
  const posts = withEmail.filter((f) => f.method === 'post');
  const pool = posts.length > 0 ? posts : withEmail;
  return pool.reduce((a, b) => (b.fields.length > a.fields.length ? b : a));
}

// ── Judging the response ────────────────────────────────────────────────────

/**
 * A challenge is a page whose *whole purpose* is the challenge — either a widget
 * being rendered, or an interstitial that says so in its title.
 *
 * `challenge-platform` and `cf-browser-verification` are deliberately **not**
 * here. They are script references that appear on ordinary pages served through
 * Cloudflare, and matching them mislabelled every Substack `403` — whose body is
 * plainly `<title>Error - Substack</title> Something has gone terribly wrong` —
 * as a CAPTCHA. That is a rejection, and calling it a challenge sends the ladder
 * to a browser instead of recording that the endpoint said no.
 *
 * Third time this class of bug has bitten on this project: mentioning a thing is
 * not doing it. Match the widget call or the interstitial title, nothing weaker.
 */
const REAL_CHALLENGE =
  /turnstile\.render\s*\(|grecaptcha\.(render|execute)\s*\(|hcaptcha\.render\s*\(|<title>[^<]*(just a moment|bot check|attention required|captcha)/i;

/**
 * A challenge served *instead of* the page, before anything was submitted.
 *
 * Distinct from `CAPTCHA_ON_SUBMIT`, which means the form was found, filled and
 * submitted and the challenge came back. This means we never saw the site.
 * Both end at rung 4, but only one is a statement about the publisher's form.
 *
 * Lives here, exported, because two callers need it and they must not drift:
 * the browser rung (rung 3) and the cheap pre-screen that decides whether a
 * browser run is worth starting at all. `creatorscience.com` cost a full
 * Chromium launch to learn what this predicate answers from a plain GET —
 * `<title>Just a moment...</title>`, 6218 bytes, `challenge-platform`, zero
 * forms.
 *
 * The `<form>` clause matters: `challenge-platform` is injected into ordinary
 * pages served through Cloudflare, so its presence alone is not a challenge —
 * that is the same over-match that once labelled five plain Substack 403s as
 * CAPTCHAs. A real interstitial has no form on it.
 */
export function isChallengePage(html: string): boolean {
  const head = html.slice(0, 6000);
  return (
    /<title>[^<]*just a moment/i.test(head) ||
    (/__cf_chl|cf-browser-verification/i.test(head) && !/<form/i.test(html))
  );
}

/** Where you landed is a far stronger signal than what the page says. */
const URL_SUCCESS =
  /success|thank|confirm|one-more-step|almost|check-?your-?email|subscribed|welcome/i;

const TEXT_SUCCESS =
  /thank you|thanks for|check your (inbox|email)|confirm(ation)? (required|your)|almost done|you'?re (now )?subscribed|we'?ve sent|has been added/i;

const TEXT_ERROR =
  /invalid email|already subscribed|error|failed|not allowed|forbidden|try again|required field|blocked/i;

/** Vendor JS is not page copy. Strip it before reading text. */
export function visibleText(html: string): string {
  return html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');
}

export function classifyResponse(input: {
  status: number;
  body: string;
  finalUrl: string;
  emailFieldName: string | null;
}): Outcome {
  if (REAL_CHALLENGE.test(input.body.slice(0, 40_000))) return 'CAPTCHA_ON_SUBMIT';
  if (input.status >= 400) return 'REJECTED';
  if (URL_SUCCESS.test(input.finalUrl)) return 'ACCEPTED';
  const text = visibleText(input.body).slice(0, 20_000);
  if (TEXT_SUCCESS.test(text)) return 'ACCEPTED';
  if (TEXT_ERROR.test(text)) return 'REJECTED';
  // The form came back at us with nothing else to say.
  if (input.emailFieldName && input.body.includes(`name="${input.emailFieldName}"`)) {
    return 'SILENTLY_SWALLOWED';
  }
  return 'UNCLEAR_200';
}
