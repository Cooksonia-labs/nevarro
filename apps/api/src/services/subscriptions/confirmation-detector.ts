/**
 * Decide whether an inbound message is the double opt-in confirmation for a
 * signup *this reader asked us to make*, and which link completes it.
 *
 * Pure — no I/O, no clock of its own — so every gate is unit-testable and every
 * refusal is a named value rather than a silent `false`. Mirrors the shape of
 * `services/email/newsletter-detector.js`, which is the other classifier in this
 * pipeline.
 *
 * ## Why this is security-sensitive
 *
 * Saying yes here causes the server to fetch a URL chosen by whoever sent the
 * mail. A reader's alias is not a secret in the cryptographic sense — it can be
 * observed by any publisher they ever hand it to — so "mail arrived at the
 * alias" is *not* evidence the sender is trustworthy. The gates below exist so
 * that an unsolicited message can never reach the fetch:
 *
 * 1. `not_pending`      — the reader never asked for this signup.
 * 2. `suspect_auth`     — the message failed alignment; it may not create trust.
 * 3. `stale`            — the request is old enough that a confirmation is
 *                         no longer plausibly ours.
 * 4. `too_many_links`   — an ordinary edition, not a confirmation.
 * 5. `host_mismatch`    — the link does not lead back to the publisher we were
 *                         signing up with.
 *
 * Gate 5 is the load-bearing one. Without it, anyone who learns a reader's
 * alias can post a plausible "confirm your subscription" during the pending
 * window and have us fetch a URL of their choosing.
 */
import { hostOfAddress } from '../email/spoof-guard.js';

/** How long after the signup request a confirmation is still plausibly ours. */
export const CONFIRMATION_WINDOW_MS = 72 * 60 * 60 * 1000;

/**
 * A confirmation mail is a short message built around one action. Editions are
 * link-dense. This is defence in depth — an edition classifies as `newsletter`
 * and never reaches this code — but the rule "never follow links in an ordinary
 * edition" should be enforced here too, not just implied by call order.
 */
export const MAX_CANDIDATE_LINKS = 5;

/**
 * Where each platform actually hosts its confirmation link. A Substack
 * confirmation for `foo.substack.com` is signed off at `substack.com`, so
 * matching the publication domain alone would refuse every real confirmation.
 *
 * Mirrors `DOUBLE_OPT_IN_PLATFORMS` in `provisioning-policy.ts` — that set says
 * *which* platforms confirm by mail; this map says *where* they confirm from.
 */
const PLATFORM_CONFIRMATION_HOSTS: Readonly<Record<string, readonly string[]>> = {
  substack: ['substack.com'],
  ghost: ['ghost.io'],
  beehiiv: ['beehiiv.com'],
  buttondown: ['buttondown.email', 'buttondown.com'],
};

/** Phrases that distinguish a confirmation from every other kind of mail. */
const CONFIRMATION_PHRASES: readonly RegExp[] = [
  /\bconfirm(?:ing)?\s+(?:your\s+)?(?:e-?mail|subscription|signup|sign-up)\b/i,
  /\bverify\s+(?:your\s+)?(?:e-?mail|subscription|address)\b/i,
  /\bactivate\s+(?:your\s+)?subscription\b/i,
  /\bclick\s+(?:the\s+link\s+)?(?:below\s+)?to\s+confirm\b/i,
  /\bconfirm\s+that\s+you\s+want\s+to\b/i,
  /\bone\s+more\s+step\b/i,
  /\bplease\s+confirm\b/i,
];

/** Link text/paths that mark the action link rather than a footer link. */
const ACTION_HINT = /confirm|verify|activate|opt[-_]?in|subscribe/i;

/**
 * Footer furniture. Following an unsubscribe link while trying to *complete* a
 * signup would be the worst possible misfire, so it is excluded explicitly
 * rather than left to the action-hint ranking.
 */
const BOILERPLATE = /unsubscribe|privacy|terms|help|support|twitter\.com|facebook\.com|x\.com/i;

export interface ConfirmationMessage {
  subject: string;
  textBody: string;
  htmlBody: string;
}

export interface PendingSignup {
  /**
   * Where the **publisher relationship** is. This is the field gate 1 reads.
   *
   * Not `provisionState`, which answers a different question — "can the reader
   * see content" — and is set to ACTIVE by the RSS short-circuit the moment a
   * feed parses, before any publisher has heard of the reader. Reading it here
   * meant every feed-parsing publication had a dead confirmation path:
   * measured on `platformer.news`, where the alias was written at 01:25:26.730,
   * the row was marked ACTIVE in the same millisecond, and the publisher's real
   * confirmation arrived 39 seconds later and was refused as `not_pending`.
   *
   * Null for a row that predates the subscribe state machine.
   */
  subscribeState: string | null;
  provisionState: string;
  provisionUpdatedAt: Date | null;
  /** Domain of the publication we were signing up with. */
  expectedDomain: string | null;
  /** `NewsletterSource.platform`, when the catalog knew it. */
  platform: string | null;
}

/**
 * The states in which no signup is in flight, so no confirmation can apply.
 *
 * `ACTIVE` — already delivering; a "confirmation" now is not one.
 * `LAPSED` — was delivering and stopped; the sweeper re-derives from the top,
 *            and until it does there is no in-flight signup to confirm.
 * `NEEDS_HUMAN` — automation gave up; a link arriving does not change that.
 * `CANCELLED` — the reader said stop, which outranks anything a publisher sends.
 *
 * A null state is a row that predates the machine. Treated as terminal: the
 * subscribe path never ran for it, so there is no signup of ours in flight and
 * accepting a link would be acting on a relationship we never started.
 */
const TERMINAL_SUBSCRIBE_STATES = new Set(['ACTIVE', 'LAPSED', 'NEEDS_HUMAN', 'CANCELLED']);

export function isTerminalSubscribeState(state: string | null | undefined): boolean {
  if (!state) return true;
  return TERMINAL_SUBSCRIBE_STATES.has(state);
}

export type RefusalReason =
  | 'not_pending'
  | 'suspect_auth'
  | 'no_pending_timestamp'
  | 'stale'
  | 'unknown_publisher'
  | 'no_confirmation_language'
  | 'no_candidate_link'
  | 'too_many_links'
  | 'host_mismatch';

export type ConfirmationVerdict =
  | { confirmed: false; reason: RefusalReason }
  | { confirmed: true; url: string; host: string; matchedOn: string[] };

export interface DetectConfirmationInput {
  message: ConfirmationMessage;
  pending: PendingSignup;
  /** `authVerdict === 'suspect'` — may attribute a delivery, may not grant one. */
  suspect: boolean;
  now: Date;
}

/** Strip tags so phrase matching sees the same words a reader would. */
function visibleText(message: ConfirmationMessage): string {
  const fromHtml = message.htmlBody.replace(/<[^>]*>/g, ' ');
  return `${message.subject} ${message.textBody} ${fromHtml}`.replace(/\s+/g, ' ');
}

/** Every http(s) URL in the message, from hrefs and from bare text. */
function extractLinks(message: ConfirmationMessage): string[] {
  const found: string[] = [];
  const seen = new Set<string>();

  const push = (raw: string): void => {
    const url = raw.replace(/[.,;:)\]"']+$/, '');
    if (!/^https?:\/\//i.test(url)) return;
    if (seen.has(url)) return;
    seen.add(url);
    found.push(url);
  };

  for (const match of message.htmlBody.matchAll(/href\s*=\s*["']([^"']+)["']/gi)) {
    push(match[1] ?? '');
  }
  for (const match of message.textBody.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
    push(match[0]);
  }
  return found;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Hosts that may legitimately carry this publication's confirmation. A link is
 * allowed on one of these or a subdomain of it.
 *
 * The publication's own domain is used as it is (less a leading `www.`), never
 * folded to its last two labels. The fold turned `thetimes.co.uk` into `co.uk`,
 * which made every `*.co.uk` site a valid confirmation host for that
 * publication (SECURITY-REVIEW F-20). Platforms that legitimately send
 * confirmations from somewhere else are listed in
 * `PLATFORM_CONFIRMATION_HOSTS`, which is the mechanism for that case.
 */
function allowedHosts(pending: PendingSignup): string[] {
  const hosts: string[] = [];
  if (pending.expectedDomain) {
    const own = hostOfAddress(pending.expectedDomain).replace(/^www\./, '');
    if (own) hosts.push(own);
  }
  const platform = pending.platform?.toLowerCase() ?? '';
  for (const host of PLATFORM_CONFIRMATION_HOSTS[platform] ?? []) hosts.push(host);
  return hosts;
}

export function detectConfirmation(input: DetectConfirmationInput): ConfirmationVerdict {
  const { message, pending, suspect, now } = input;

  // 1. Only ever a signup that is still in flight for THIS subscription.
  //
  // Stated as "not terminal" rather than as a list of accepted states, and that
  // is the whole point. The submit path walks RESOLVING -> SUBMITTING ->
  // AWAITING_CONFIRMATION *after* the provider call returns, so a publisher who
  // confirms quickly beats the walk: Platformer confirmed in 39 seconds, and a
  // faster one beats it to SUBMITTING or even leaves the row at REQUESTED.
  // Enumerating states closes one instance of that race and leaves the class
  // open — every faster publisher is a new state to remember to add.
  //
  // The safety property does not come from the shortness of the list. It comes
  // from the **alias binding**: this mail arrived at this subscription's own
  // per-source address, which is handed to exactly one publisher during exactly
  // one signup. Given that, the only question left is "is this finished", and
  // the terminal states are the answer.
  if (isTerminalSubscribeState(pending.subscribeState)) {
    return { confirmed: false, reason: 'not_pending' };
  }

  // 2. Suspect mail may attribute a delivery but must never grant one.
  if (suspect) return { confirmed: false, reason: 'suspect_auth' };

  // 3. Time-bound. A confirmation for a request we can't date isn't confirmed.
  if (!pending.provisionUpdatedAt) {
    return { confirmed: false, reason: 'no_pending_timestamp' };
  }
  if (now.getTime() - pending.provisionUpdatedAt.getTime() > CONFIRMATION_WINDOW_MS) {
    return { confirmed: false, reason: 'stale' };
  }

  // 4. With no publisher to compare against, gate 5 cannot be enforced — so
  //    refuse rather than fall through to an unconstrained fetch.
  const hosts = allowedHosts(pending);
  if (hosts.length === 0) return { confirmed: false, reason: 'unknown_publisher' };

  const text = visibleText(message);
  const matchedPhrases = CONFIRMATION_PHRASES.filter((re) => re.test(text));
  if (matchedPhrases.length === 0) {
    return { confirmed: false, reason: 'no_confirmation_language' };
  }

  const links = extractLinks(message).filter((url) => !BOILERPLATE.test(url));
  if (links.length === 0) return { confirmed: false, reason: 'no_candidate_link' };
  if (links.length > MAX_CANDIDATE_LINKS) {
    return { confirmed: false, reason: 'too_many_links' };
  }

  // 5. The link must lead back to the publisher we were signing up with.
  const onHost = links.filter((url) => {
    const host = hostOf(url);
    return host !== null && hosts.some((h) => host === h || host.endsWith(`.${h}`));
  });
  if (onHost.length === 0) return { confirmed: false, reason: 'host_mismatch' };

  const chosen = onHost.find((url) => ACTION_HINT.test(url)) ?? onHost[0]!;
  const host = hostOf(chosen)!;

  const matchedOn = [
    `phrases:${matchedPhrases.length}`,
    `host:${host}`,
    ...(ACTION_HINT.test(chosen) ? ['action-hint'] : []),
  ];
  return { confirmed: true, url: chosen, host, matchedOn };
}
