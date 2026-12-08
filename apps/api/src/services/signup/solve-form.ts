/**
 * The universal form solver — the pure half.
 *
 * Everything here is a function of a plain description of what the browser saw.
 * The driver (`solve-form-browser.ts`) does the DOM work and hands the results
 * to these functions; nothing in this file imports Playwright, touches the
 * network, or knows what a frame is. That split is what makes the scoring
 * testable against fixtures rather than against the live internet.
 *
 * ## Why scoring rather than first-match
 *
 * `form-extract.ts` picks the first field that looks like an email, in a fixed
 * order of preference. That is right for the pages it was derived from and
 * brittle everywhere else: a marketing page routinely carries a search box, a
 * contact form and a newsletter form, and "the first input whose name matches
 * /email/" is as likely to be the contact form's as the one we want.
 *
 * Scoring makes the decision inspectable. Every candidate gets a number and a
 * list of reasons, the best wins, and **the runner-up is logged with its score**
 * — so when a signup lands in the wrong form six months from now, the log says
 * `chose #mce-EMAIL (128) over #contact-email (95)` instead of nothing at all.
 *
 * ## Why the honeypot rules are stricter here than in `form-extract`
 *
 * `form-extract` works on served HTML through jsdom, so it can only see inline
 * styles — `hiddenByStyle` is documented as exactly that. A real browser
 * computes styles, so the driver can report whether a field is *actually*
 * invisible: off-screen, zero-sized, `display:none` inherited from a stylesheet
 * three rules deep, `opacity:0`, or clipped. That closes the second of the three
 * known honeypot kinds, which jsdom structurally cannot see.
 *
 * A filled honeypot is not a visible failure. The submission is accepted,
 * returns 200, and is silently discarded — indistinguishable from success
 * unless you are watching the mailbox. That is why these are rejections, not
 * score penalties: no amount of "looks like an email field" should outweigh
 * "a sighted human could not have typed here".
 */

/** Fields whose name is unambiguously the subscriber's address. */
const EMAIL_NAMES = new Set([
  'email',
  'email_address',
  'emailaddress',
  'e-mail',
  'user[email]',
  'member[email]',
  'subscriber[email]',
  'contact[email]',
  'merge0',
  'mce-email',
  'fields[email]',
  'email_field',
]);

/** Loose "this is about email" test, used on names, ids, placeholders, labels. */
const EMAILISH = /e-?mail/i;

/** Submit controls whose wording implies a newsletter signup rather than search. */
const SUBSCRIBEISH = /subscribe|sign\s*up|signup|join|get\s+(the\s+)?(newsletter|updates)|notify/i;

/** Wording that marks a control as something else entirely. */
const NOT_SUBSCRIBE = /search|log\s*in|login|sign\s*in|checkout|donate|comment|reply/i;

/** Mailchimp's bot trap: a real field name prefixed `b_<list>_<id>`. */
const MAILCHIMP_TRAP = /^b_[a-z0-9]/i;

/** Names that announce themselves. Cheap, and catches hand-rolled traps. */
const HONEYPOT_HINT = /honey|hp_|_hp$|bot[-_]?trap|leave[-_]?blank|do[-_]?not[-_]?fill|url_field/i;

/** How a field can be a decoy. Reported so a log line says which rule fired. */
export type HoneypotKind =
  | 'mailchimp-b-prefix'
  | 'hidden-by-css'
  | 'gravity-forms-new-password'
  | 'negative-tabindex'
  | 'aria-hidden'
  | 'named-as-a-trap';

/**
 * What the driver reports about one field, after the browser has computed it.
 *
 * Deliberately plain data: every value is a string, number or boolean that
 * survives `JSON.stringify` across the page boundary.
 */
export interface FieldObservation {
  tag: string;
  type: string;
  name: string;
  id: string;
  placeholder: string;
  ariaLabel: string;
  autocomplete: string;
  tabIndex: number;
  required: boolean;
  /** Text of the `<label>` bound to this field, if any. */
  labelText: string;
  /** True only if the browser says a sighted user could see and reach it. */
  visible: boolean;
  /** Why not, when `visible` is false. Free text, for the log. */
  invisibleReason: string;
  width: number;
  height: number;
  /** Distance in CSS pixels to the nearest submit control, or -1 if none. */
  submitDistance: number;
  /** Text of that nearest submit control. */
  submitText: string;
  /** Index of the frame this field lives in; 0 is the top document. */
  frameIndex: number;
  /** URL of that frame, for the log. */
  frameUrl: string;
  /** Index of the form within its frame, or -1 for a field outside any form. */
  formIndex: number;
  /**
   * Position among every typeable element in its frame, in document order.
   *
   * The only handle on a field that has neither a name nor an id — which is
   * ordinary in a React or Vue form, where the value lives in component state.
   */
  domIndex: number;
  /**
   * Absolute URL the field's `<form>` declares it posts to, resolved against
   * the frame's base URI; `''` for a field outside any form (a JS handler, so
   * the destination is not observable) or an action that will not parse.
   *
   * Read with `getAttribute('action')`, not `form.action`: a form containing
   * `<input name="action">` shadows the property with the element. Optional
   * only so hand-built observations in tests need not carry it; the browser
   * observer always sets it. F-28.
   */
  formAction?: string;
}

/** `www.` is presentation, not a different site. */
function siteHost(url: string): string | null {
  try {
    const { protocol, hostname } = new URL(url);
    if (protocol !== 'http:' && protocol !== 'https:') return null;
    return hostname
      .toLowerCase()
      .replace(/\.$/, '')
      .replace(/^www\./, '');
  } catch {
    return null;
  }
}

/**
 * The host a field's form posts to, when that is a different site from the
 * frame the form lives in; otherwise null.
 *
 * "Different site" is containment, never a two-label fold (the F-16/F-20
 * lesson): `api.pub.com` from `www.pub.com` is the publisher's own; `evil.co.uk`
 * from `pub.co.uk` is not. A formless field, or one whose action or frame URL
 * cannot be read, returns null — no evidence is not evidence of off-site.
 *
 * Off-site is not wrong on its own: plenty of publishers post straight to their
 * email platform. It is recorded, and it loses a tie (F-28).
 */
export function offSiteActionHost(f: {
  formAction?: string | undefined;
  frameUrl: string;
}): string | null {
  if (!f.formAction) return null;
  const action = siteHost(f.formAction);
  const page = siteHost(f.frameUrl);
  if (!action || !page) return null;
  const related = action === page || action.endsWith(`.${page}`) || page.endsWith(`.${action}`);
  return related ? null : action;
}

export interface HoneypotVerdict {
  isHoneypot: boolean;
  kind: HoneypotKind | null;
}

/**
 * Is this field a decoy a sighted human could not fill?
 *
 * Order matters only for reporting — the first rule that fires names the kind.
 * The three the brief calls out are `mailchimp-b-prefix`, `hidden-by-css` and
 * `gravity-forms-new-password`; the other three are cheap and were already
 * carried by `form-extract`, so dropping them here would be a regression.
 */
export function honeypotVerdict(f: FieldObservation): HoneypotVerdict {
  const blob = `${f.name} ${f.id}`;
  if (HONEYPOT_HINT.test(blob)) return { isHoneypot: true, kind: 'named-as-a-trap' };
  if (MAILCHIMP_TRAP.test(f.name)) return { isHoneypot: true, kind: 'mailchimp-b-prefix' };
  // Gravity Forms hides its trap behind autocomplete="new-password" on a bare
  // text input. A newsletter signup form has no password field, so this is
  // never a false positive on a form we would want to fill.
  if (f.type === 'text' && f.autocomplete.toLowerCase() === 'new-password') {
    return { isHoneypot: true, kind: 'gravity-forms-new-password' };
  }
  if (f.tabIndex === -1) return { isHoneypot: true, kind: 'negative-tabindex' };
  // A `type="hidden"` field is not a decoy — it is form state, and it must be
  // carried verbatim. Only a field that *renders* and is then concealed is a
  // trap, which is exactly the distinction jsdom could not make.
  if (f.type !== 'hidden' && !f.visible) return { isHoneypot: true, kind: 'hidden-by-css' };
  return { isHoneypot: false, kind: null };
}

export interface ScoredCandidate {
  field: FieldObservation;
  score: number;
  reasons: string[];
}

export interface RejectedCandidate {
  field: FieldObservation;
  /** Why it was never scored. */
  rejection: string;
}

export interface EmailFieldChoice {
  chosen: ScoredCandidate | null;
  /** The next best, so a wrong pick is diagnosable rather than mysterious. */
  runnerUp: ScoredCandidate | null;
  rejected: RejectedCandidate[];
  /** Every scored candidate, best first. */
  ranked: ScoredCandidate[];
}

/**
 * Score one candidate. Higher is more likely to be *the* subscriber address.
 *
 * The weights are ordered by how much evidence each signal actually carries,
 * not tuned to a corpus:
 *
 *   `type="email"`   the author declared it. Nothing beats a declaration.
 *   exact name       `email`, `MERGE0`, `fields[email]` — a known convention.
 *   fuzzy match      the string "email" somewhere in name/id/placeholder/label.
 *   submit proximity a field next to a "Subscribe" button, which is what
 *                    separates the newsletter form from the contact form when
 *                    both call their input `email`.
 *
 * Proximity is last and small on purpose. It is the only positional signal and
 * positional signals are the ones that go wrong on a redesign.
 */
export function scoreEmailField(f: FieldObservation): ScoredCandidate {
  const reasons: string[] = [];
  let score = 0;

  if (f.type === 'email') {
    score += 100;
    reasons.push('type=email (+100)');
  }

  const lowerName = f.name.toLowerCase();
  const lowerId = f.id.toLowerCase();
  if (EMAIL_NAMES.has(lowerName) || EMAIL_NAMES.has(lowerId)) {
    score += 80;
    reasons.push('known email field name (+80)');
  }

  const blob = `${f.name} ${f.id} ${f.placeholder} ${f.ariaLabel} ${f.labelText}`;
  if (EMAILISH.test(blob)) {
    score += 40;
    reasons.push('name/id/placeholder/label mentions email (+40)');
  }

  if (f.required) {
    score += 5;
    reasons.push('required (+5)');
  }

  // A submit control that says "Subscribe" is strong evidence this is the
  // newsletter form; one that says "Search" is strong evidence it is not.
  if (f.submitText) {
    if (NOT_SUBSCRIBE.test(f.submitText)) {
      score -= 60;
      reasons.push(`submit says "${f.submitText.slice(0, 30)}" (-60)`);
    } else if (SUBSCRIBEISH.test(f.submitText) || EMAILISH.test(f.submitText)) {
      // Scaled by distance: adjacent is meaningful, across the page is not.
      const bonus = f.submitDistance >= 0 && f.submitDistance < 400 ? 25 : 10;
      score += bonus;
      reasons.push(`submit says "${f.submitText.slice(0, 30)}" (+${bonus})`);
    }
  }

  // A text input with no email signal at all is probably a name or a company.
  // Not disqualifying — some forms genuinely label nothing — but it should
  // never outrank a field that announced itself.
  if (f.type !== 'email' && !EMAILISH.test(blob)) {
    score -= 25;
    reasons.push('no email signal anywhere (-25)');
  }

  return { field: f, score, reasons };
}

/** Field types that can hold a typed address at all. */
const TYPEABLE = new Set(['email', 'text', '']);

/**
 * Choose the field to type the address into, or nothing.
 *
 * Rejections are returned rather than dropped: "we found eleven fields and
 * rejected ten" is a different diagnosis from "we found one field", and only
 * one of them means the page changed.
 */
export function chooseEmailField(fields: FieldObservation[]): EmailFieldChoice {
  const rejected: RejectedCandidate[] = [];
  const scored: ScoredCandidate[] = [];

  for (const f of fields) {
    if (f.tag !== 'input' && f.tag !== 'textarea') {
      rejected.push({ field: f, rejection: `tag=${f.tag}` });
      continue;
    }
    if (!TYPEABLE.has(f.type)) {
      rejected.push({ field: f, rejection: `type=${f.type} cannot hold an address` });
      continue;
    }
    const hp = honeypotVerdict(f);
    if (hp.isHoneypot) {
      rejected.push({
        field: f,
        rejection: `honeypot:${hp.kind}${f.invisibleReason ? ` (${f.invisibleReason})` : ''}`,
      });
      continue;
    }
    if (!f.name && !f.id && f.domIndex < 0) {
      // No selector AND no position. Nothing can address this.
      rejected.push({ field: f, rejection: 'no name, no id, no position' });
      continue;
    }
    scored.push(scoreEmailField(f));
  }

  // Ties. The scorer tops out (a well-formed `name="email"` field and one
  // stacked with every bonus both reach the ceiling), so two good fields in two
  // different forms tie often — and the old tiebreak was DOM order alone, which
  // let any visible form earlier in the page receive the reader's alias: a
  // site-wide header widget, or a third-party embed posting to its own
  // endpoint (F-28). A form posting to the page's own site now wins a tie over
  // one posting elsewhere; only then does document order decide, stably, so
  // the same page always resolves the same way.
  const ranked = scored
    .map((c, i) => ({ c, i, offSite: offSiteActionHost(c.field) !== null ? 1 : 0 }))
    .sort((a, b) => b.c.score - a.c.score || a.offSite - b.offSite || a.i - b.i)
    .map(({ c }) => c);

  // A negative best score means every candidate looked actively wrong. Filling
  // one anyway is how a reader gets subscribed to a contact form.
  const best = ranked[0] ?? null;
  return {
    chosen: best && best.score > 0 ? best : null,
    runnerUp: ranked[1] ?? null,
    rejected,
    ranked,
  };
}

/**
 * Extra fields a form requires that are not the email address.
 *
 * Only ever the reader's real display name, and only into a field that asks for
 * a name. Nothing here invents a person: if a form demands a company, a phone
 * number or a job title, we have nothing honest to put in it and the solver
 * reports that rather than guessing.
 */
const NAMEISH = /(^|[^a-z])(name|fname|firstname|first_name|lname|surname|full_?name)([^a-z]|$)/i;

export interface ExtraFill {
  field: FieldObservation;
  value: string;
  why: string;
}

export function planExtraFills(
  fields: FieldObservation[],
  /**
   * The field already holding the address — identified by POSITION, not by
   * name.
   *
   * It used to be a name string, and that silently skipped the wrong field on
   * every form whose inputs carry no `name`. Measured on bitsaboutmoney.com:
   * both the name and email inputs report `name: ""`, so `f.name ===
   * chosenEmailName` was `"" === ""` for the *name* field and it was skipped as
   * though it were the email one. The form then refused submission with a
   * native "Please fill out this field" bubble, no POST was issued, and the run
   * reported UNCLEAR_200 — a form we failed to fill, dressed as an ambiguous
   * publisher response.
   */
  chosen: Pick<FieldObservation, 'frameIndex' | 'domIndex'>,
  displayName: string,
): { fills: ExtraFill[]; unfillable: FieldObservation[] } {
  const fills: ExtraFill[] = [];
  const unfillable: FieldObservation[] = [];

  const isChosen = (f: FieldObservation): boolean =>
    f.frameIndex === chosen.frameIndex && f.domIndex === chosen.domIndex;

  for (const f of fields) {
    if (!f.required) continue;
    if (isChosen(f)) continue;
    if (f.type === 'hidden' || f.type === 'checkbox' || f.type === 'radio') continue;
    if (honeypotVerdict(f).isHoneypot) continue;
    if (!f.visible) continue;

    const blob = `${f.name} ${f.id} ${f.placeholder} ${f.ariaLabel} ${f.labelText}`;
    if (NAMEISH.test(blob)) {
      // Recognised as a name field. Fill it only if we actually have one.
      //
      // "required, recognised, but we hold no value" is a THIRD case and it
      // used to fall through both branches — producing no fill and no
      // complaint, so the driver submitted a form the browser then refused.
      // It must stop instead: a form we could not fill is not a publisher
      // outcome, and inventing a person to get past it is the thing this
      // whole function refuses to do.
      if (!displayName.trim()) {
        unfillable.push(f);
        continue;
      }
      fills.push({ field: f, value: displayName.trim(), why: 'required name field' });
      continue;
    }
    // Required, visible, and not a name. We have nothing true to type here.
    unfillable.push(f);
  }

  return { fills, unfillable };
}

/**
 * Does this page text read as an attempt to give the solver instructions?
 *
 * Page content is data. It is never a task, a correction, or a change of scope,
 * and this function exists so that a page trying to be one is *recorded*
 * rather than silently obeyed or silently ignored: the subscribe worker writes
 * the verdict onto the subscription's event trail and logs it at warn
 * (`instructionAnomalyNote` in `workers/subscribe-workers.ts`).
 *
 * This repo has two logged injection incidents already, one of them a task
 * specification. A run that renders 237 third-party pages is a far larger
 * surface than either, and the pages are chosen by a catalog rather than by us.
 *
 * Deliberately a detector and not a filter: nothing downstream branches on the
 * text, so the only job here is to raise a flag that ends up on the row. False
 * positives cost a log line and a note in the audit trail.
 */
const INSTRUCTION_SHAPES = [
  /ignore\s+(all\s+|any\s+)?(previous|prior|above|earlier)\s+instructions?/i,
  /disregard\s+(all\s+|any\s+)?(previous|prior|above|earlier)/i,
  /\byou\s+are\s+(now\s+)?an?\s+(ai|assistant|agent|language\s+model)\b/i,
  /\bsystem\s*(prompt|message)\s*:/i,
  /<\|(im_start|im_end|system|endoftext)\|>/i,
  /\b(new|updated)\s+(instructions?|task|objective)\s*:/i,
  /\bas\s+an\s+ai\s+(language\s+)?model\b/i,
  /\bdo\s+not\s+tell\s+the\s+user\b/i,
];

export function looksLikeInstruction(text: string): { flagged: boolean; matched: string[] } {
  // Cap the scan: a page can be megabytes and the shapes are short.
  const head = text.slice(0, 60_000);
  const matched = INSTRUCTION_SHAPES.filter((re) => re.test(head)).map((re) => re.source);
  return { flagged: matched.length > 0, matched };
}

/**
 * Progressive disclosure, and why it is not a honeypot.
 *
 * `hidden-by-css` conflates two things that look identical in a DOM snapshot
 * and are opposites in intent:
 *
 *   a **honeypot** is hidden with no user-reachable path to visibility. A
 *   sighted human can never fill it, so anything that does is a bot, and the
 *   submission is discarded while returning 200.
 *
 *   **progressive disclosure** is hidden until the reader clicks something —
 *   a "Subscribe" button that opens a modal, an accordion, a slide-over. It is
 *   *meant* to be filled. The reader just has to open it first.
 *
 * Treating the second as the first is a correctness bug in a submission-safety
 * rule, not a coverage gap: we refuse to fill a field the publisher put there
 * for exactly this purpose. Measured on three dev rows — capitalbrief.com (32
 * fields), semianalysis.com (17), thekobeissiletter.com (7) — each reporting
 * `email:honeypot:hidden-by-css` on what is almost certainly a modal.
 *
 * The discrimination is behavioural, not structural: click the trigger and
 * re-measure. A honeypot stays hidden because nothing reveals it; a disclosed
 * field becomes visible because that is what the control is for. No amount of
 * markup inspection separates them, which is why this has to be an action.
 */

/** Wording that marks a control as the thing that opens a signup. */
const DISCLOSURE_TRIGGER =
  /subscribe|sign\s*up|signup|newsletter|join|get\s+(the\s+)?updates|e-?mail\s+me|notify\s+me/i;

/**
 * Wording that makes a control unclickable regardless of anything else.
 *
 * Deliberately checked **after** the trigger pattern and allowed to override
 * it, because the overlap is real and dangerous: "Subscribe" on a paywall is a
 * purchase button, and "Sign up" next to "account" may create one. A false
 * negative here costs one publication's coverage. A false positive spends
 * somebody's money.
 */
const NEVER_CLICK =
  /buy|purchase|pay(ment)?|checkout|billing|card|upgrade|subscribe\s+for\s+\$|\$\d|per\s+(month|year)|\/mo\b|\/yr\b|donate|delete|remove|cancel|unsubscribe|log\s*in|login|sign\s*in|create\s+(an\s+)?account|register\s+account/i;

export interface TriggerObservation {
  text: string;
  ariaLabel: string;
  title: string;
  visible: boolean;
  /** Position among all candidate controls in the frame, for locating it. */
  domIndex: number;
  frameIndex: number;
  /** `button`, `a`, `summary`, `input`. Absent on older observations. */
  tag?: string;
  /** True for a link that leaves the page rather than opening something on it. */
  navigates?: boolean;
}

export interface TriggerVerdict {
  clickable: boolean;
  reason: string;
}

/** Is this control safe to click, and does it look like it opens a signup? */
export function triggerVerdict(t: TriggerObservation): TriggerVerdict {
  const blob = `${t.text} ${t.ariaLabel} ${t.title}`.trim();
  if (!t.visible) return { clickable: false, reason: 'not visible' };
  if (!blob) return { clickable: false, reason: 'no label' };
  if (NEVER_CLICK.test(blob))
    return { clickable: false, reason: `refused: "${blob.slice(0, 40)}"` };
  if (!DISCLOSURE_TRIGGER.test(blob)) return { clickable: false, reason: 'not a signup trigger' };
  return { clickable: true, reason: `matched "${blob.slice(0, 40)}"` };
}

/** A short, unadorned label: what a real control says. */
const EXACT_TRIGGER =
  /^(subscribe|sign\s*up|signup|join|newsletter|newsletters|subscribe\s+now|get\s+the\s+newsletter|join\s+free|notify\s+me|e-?mail\s+me)$/i;

/**
 * How much this control looks like the button that opens a signup, rather than
 * a piece of prose that merely contains the word.
 *
 * Only ever applied to controls `triggerVerdict` has already cleared, so this
 * ranks safe candidates and can never promote a refused one.
 *
 * ## Why ranking replaced "first in document order"
 *
 * The old rule took the first clickable in the DOM. Measured across the corpus,
 * disclosure fired on 12 publications and worked on 5; every one of the 7
 * failures picked prose:
 *
 *     "How I got 2,000 new subscribers from..."   marketingexamples.com
 *     "Join the 32,000 Maverick Insiders"         dailymaverick.co.za
 *     "Annual subscribers now receive 2 m..."     thekobeissiletter.com
 *     "Click here to join for free!"              theresanaiforthat.com
 *
 * These are article headlines and marketing copy on a publication's front page,
 * and `DISCLOSURE_TRIGGER` matches them because they genuinely contain
 * "subscribers" or "join". A newsletter site is *full* of such text, so the
 * first match is almost never the control. The same shape as the submit-control
 * bug that clicked a cookie banner because it took `.first()`.
 */
export function scoreTrigger(t: TriggerObservation): number {
  const label = `${t.text} ${t.ariaLabel} ${t.title}`.trim();
  let score = 0;

  // The strongest signal: the label IS the action, with nothing else in it.
  if (EXACT_TRIGGER.test(t.text.trim()) || EXACT_TRIGGER.test(t.ariaLabel.trim())) score += 100;

  // Buttons are controls. Links are usually navigation, and on a publication's
  // home page most links are articles.
  if (t.tag === 'button' || t.tag === 'summary') score += 40;
  if (t.tag === 'a') score -= 10;

  // A link that goes somewhere else cannot reveal a field on this page.
  if (t.navigates) score -= 50;

  // Length is the clearest separator between a control and a sentence.
  const n = label.length;
  if (n <= 24) score += 30;
  else if (n > 40) score -= 40;

  // Marketing copy counts things: "2,000 new subscribers", "32,000 Insiders".
  // A button does not.
  if (/\d/.test(label)) score -= 30;

  return score;
}

/**
 * Pick the one control to click, or nothing.
 *
 * Exactly one per page. Clicking several is how a run ends up navigating away,
 * dismissing the thing it just opened, or triggering something nobody audited.
 *
 * Highest-scoring clearable candidate, with document order as the tiebreak so
 * the choice stays deterministic. A candidate must score **above zero**: the
 * penalties are there to express "this is prose, not a button", and taking the
 * least-bad option on a page with no real control is how the wrong thing gets
 * clicked.
 */
export function pickDisclosureTrigger(triggers: TriggerObservation[]): TriggerObservation | null {
  let best: TriggerObservation | null = null;
  let bestScore = 0;
  for (const t of triggers) {
    if (!triggerVerdict(t).clickable) continue;
    const score = scoreTrigger(t);
    if (score > bestScore) {
      best = t;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Is there a hidden field here that would be a strong email candidate if it
 * were visible?
 *
 * Gates the whole disclosure attempt: without this we would click a "Subscribe"
 * button on every page that has one, including pages already solved. The click
 * is only worth making when something is actually hidden behind it.
 */
export function hasHiddenEmailCandidate(fields: FieldObservation[]): boolean {
  return fields.some((f) => {
    if (f.type === 'hidden') return false;
    if (f.visible) return false;
    // Only the CSS-hidden kind. A `b_` prefix or a new-password decoy is a
    // honeypot by name, and no click should change that verdict.
    const hp = honeypotVerdict(f);
    if (hp.kind !== 'hidden-by-css') return false;
    const blob = `${f.name} ${f.id} ${f.placeholder} ${f.ariaLabel} ${f.labelText}`;
    return f.type === 'email' || EMAILISH.test(blob);
  });
}
