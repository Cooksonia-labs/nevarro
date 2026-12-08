/**
 * Heuristic newsletter classifier. Pure function over a ParsedEmail — no
 * I/O — so every signal is unit-testable and every decision can be logged
 * as structured JSON (score + signals) by the caller.
 *
 * @typedef {'newsletter' | 'unclassified' | 'discard'} Classification
 *
 * @typedef {object} DetectionResult
 * @property {number} score
 * @property {Classification} classification
 * @property {string[]} signals  e.g. ['list-unsubscribe:+40', 'list-id:+30']
 */
import { registrableDomain } from './spoof-guard.js';

export const NEWSLETTER_THRESHOLD = 50;
export const UNCLASSIFIED_THRESHOLD = 30;

/** Domains of known email service providers — strong newsletter signal. */
const ESP_DOMAINS = [
  'substack.com',
  'beehiiv.com',
  'mailchimp.com',
  'ghost.io',
  'convertkit.com',
  'buttondown.email',
  'revue.co',
  'patreon.com',
];

/**
 * @param {string} fromEmail
 * @returns {boolean}
 */
function isKnownEspDomain(fromEmail) {
  const at = fromEmail.lastIndexOf('@');
  if (at === -1) return false;
  const domain = fromEmail.slice(at + 1);
  return ESP_DOMAINS.some((esp) => domain === esp || domain.endsWith(`.${esp}`));
}

/**
 * Classify a parsed inbound email as newsletter / unclassified / discard.
 *
 * @param {import('./mime-parser.js').ParsedEmail} parsed
 * @returns {DetectionResult}
 */
export function detectNewsletter(parsed) {
  let score = 0;
  /** @type {string[]} */
  const signals = [];

  /**
   * @param {string} name
   * @param {number} points
   */
  const add = (name, points) => {
    score += points;
    signals.push(`${name}:${points > 0 ? '+' : ''}${points}`);
  };

  if (parsed.listUnsubscribeHttp || parsed.listUnsubscribeMailto) {
    add('list-unsubscribe', 40);
  }
  // RFC 8058 one-click unsubscribe. Nothing sends this but a compliant bulk
  // mailer: it exists so a mailbox provider's "unsubscribe" button can POST
  // without a human, and a person writing to a person has no reason to offer it.
  //
  // Deliberately modest. It only ever co-occurs with `List-Unsubscribe` — the
  // RFC requires both — so it is not independent evidence so much as a
  // stronger reading of evidence already counted. At +10 the pair alone reaches
  // the threshold, which is the intended claim: a mailer offering one-click
  // unsubscribe is running a list.
  if (parsed.listUnsubscribePost) {
    add('list-unsubscribe-post', 10);
  }
  if (parsed.headers.has('list-id')) {
    add('list-id', 30);
  }
  const precedence = (parsed.headers.get('precedence') ?? '').trim().toLowerCase();
  if (precedence === 'bulk' || precedence === 'list') {
    add('precedence-bulk', 20);
  }

  const totalBodyLength = parsed.htmlBody.length + parsed.textBody.length;
  if (totalBodyLength > 0 && parsed.htmlBody.length / totalBodyLength > 0.6) {
    add('html-ratio', 15);
  }

  if (isKnownEspDomain(parsed.fromEmail)) {
    add('esp-domain', 25);
  }

  // A Reply-To pointing somewhere *else entirely* is the signal here: mail that
  // wants your answer to reach a different organisation than the one that sent
  // it looks like a person, or a forward, not a publication.
  //
  // Merely differing from `From:` is not that, and testing for it penalised
  // ordinary list configuration. Measured on real inbound mail: Morning Brew
  // sends `From: crew@morningbrew.com` with `Reply-To: crewreplies@morningbrew.com`
  // — two role mailboxes at one publisher — and lost 20 points for it, which
  // left a genuine edition scoring 55 against a threshold of 50 and the welcome
  // mail at 35, discarded. `noreply@` + `replies@` is the house style of most
  // ESPs, so this fired on close to every publication we carry.
  //
  // Same registrable domain, and it is the publisher's own reply address.
  if (
    parsed.replyTo &&
    parsed.replyTo !== parsed.fromEmail &&
    registrableDomain(parsed.replyTo) !== registrableDomain(parsed.fromEmail)
  ) {
    add('third-party-reply-to', -20);
  }

  if (parsed.attachments.some((a) => a.contentType.toLowerCase().startsWith('text/calendar'))) {
    add('calendar-invite', -50);
  }

  if (/^\s*(re|fwd?):/i.test(parsed.subject)) {
    add('reply-or-forward-subject', -30);
  }

  /** @type {Classification} */
  const classification =
    score >= NEWSLETTER_THRESHOLD
      ? 'newsletter'
      : score >= UNCLASSIFIED_THRESHOLD
        ? 'unclassified'
        : 'discard';

  return { score, classification, signals };
}
