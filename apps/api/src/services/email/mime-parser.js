import { createHash } from 'node:crypto';

/**
 * Parsed, normalized view of one inbound email. Built from the Postmark
 * inbound webhook payload (see schemas/inbound.ts); every downstream
 * pipeline stage (detection, sanitization, storage, sender linking)
 * consumes this shape instead of the raw payload.
 *
 * @typedef {object} ParsedEmail
 * @property {string} htmlBody
 * @property {string} textBody
 * @property {Map<string, string>} headers   lowercased header name -> value
 * @property {string | null} listUnsubscribeHttp
 * @property {string | null} listUnsubscribeMailto
 * @property {boolean} listUnsubscribePost   RFC 8058 one-click support
 * @property {string} fromEmail              normalized: no display name, lowercased
 * @property {string} fromName
 * @property {string | null} replyTo         normalized like fromEmail
 * @property {string[]} toAddresses          all recipient addresses, lowercased
 * @property {string | null} envelopeRecipient
 *   The SMTP envelope recipient (RCPT TO) — who the message was *delivered* to,
 *   as opposed to whoever the `To:` header claims. ESPs rewrite `To:` routinely
 *   and list mail addresses the list, so this is the only recipient worth
 *   routing on. Every provider exposes it (Postmark `OriginalRecipient`,
 *   Mailgun `recipient`, SES `receipt.recipients[0]`).
 * @property {string} subject
 * @property {Date} date
 * @property {{ name: string, contentType: string, contentLength: number }[]} attachments
 * @property {string} messageId
 * @property {string} contentHash            sha256(subject + fromEmail + date ISO)
 */

/**
 * Strip a display name and lowercase a raw address like
 * `"Ben Thompson" <Letters@Stratechery.COM>` -> `letters@stratechery.com`.
 *
 * @param {string} raw
 * @returns {string}
 */
export function normalizeAddress(raw) {
  if (!raw) return '';
  const angled = /<([^<>]+)>/.exec(raw);
  const bare = (angled ? angled[1] : raw).trim().replace(/^"|"$/g, '');
  const at = bare.lastIndexOf('@');
  if (at === -1) return bare.toLowerCase();
  return bare.slice(0, at) + bare.slice(at).toLowerCase();
}

/**
 * Split an RFC 2369 List-Unsubscribe header into its http and mailto parts.
 * The header can carry both: `<mailto:unsub@x.com>, <https://x.com/u/1>`.
 * Bare (non-angle-bracketed) values are tolerated.
 *
 * @param {string | null | undefined} headerValue
 * @returns {{ http: string | null, mailto: string | null }}
 */
export function parseListUnsubscribe(headerValue) {
  const result = { http: null, mailto: null };
  if (!headerValue) return result;

  const bracketed = [...headerValue.matchAll(/<([^<>]+)>/g)].map((m) => m[1].trim());
  const candidates =
    bracketed.length > 0 ? bracketed : headerValue.split(',').map((part) => part.trim());

  for (const candidate of candidates) {
    if (!result.mailto && candidate.toLowerCase().startsWith('mailto:')) {
      result.mailto = candidate;
    } else if (!result.http && /^https?:\/\//i.test(candidate)) {
      result.http = candidate;
    }
  }
  return result;
}

/**
 * Deduplication key: the same issue delivered to several Nevarro addresses
 * (or retried by Postmark) hashes identically.
 *
 * @param {string} subject
 * @param {string} fromEmail
 * @param {Date} date
 * @returns {string}
 */
export function computeContentHash(subject, fromEmail, date) {
  return createHash('sha256')
    .update(subject + fromEmail + date.toISOString())
    .digest('hex');
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function asString(value) {
  return typeof value === 'string' ? value : '';
}

/**
 * Build the lowercased header map from Postmark's `Headers` array
 * (`[{ Name, Value }]`). Repeated headers keep the first value except
 * `Received`, which nobody downstream reads.
 *
 * @param {unknown} rawHeaders
 * @returns {Map<string, string>}
 */
function buildHeaderMap(rawHeaders) {
  const headers = new Map();
  if (!Array.isArray(rawHeaders)) return headers;
  for (const entry of rawHeaders) {
    if (!entry || typeof entry !== 'object') continue;
    const name = asString(entry.Name).toLowerCase();
    const value = asString(entry.Value);
    if (name && !headers.has(name)) headers.set(name, value);
  }
  return headers;
}

/**
 * Collect every recipient address from the payload (ToFull/CcFull/BccFull
 * preferred, raw To as fallback), normalized and deduplicated.
 *
 * @param {Record<string, unknown>} payload
 * @returns {string[]}
 */
function collectRecipients(payload) {
  const out = new Set();
  for (const key of ['ToFull', 'CcFull', 'BccFull']) {
    const list = payload[key];
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      const email = entry && typeof entry === 'object' ? asString(entry.Email) : '';
      if (email) out.add(normalizeAddress(email));
    }
  }
  if (out.size === 0) {
    for (const part of asString(payload.To).split(',')) {
      const normalized = normalizeAddress(part);
      if (normalized.includes('@')) out.add(normalized);
    }
  }
  return [...out];
}

/**
 * Parse a Postmark inbound webhook payload into a {@link ParsedEmail}.
 *
 * @param {Record<string, unknown>} payload
 * @returns {ParsedEmail}
 */
export function parsePostmarkInbound(payload) {
  const headers = buildHeaderMap(payload.Headers);

  const fromFull =
    payload.FromFull && typeof payload.FromFull === 'object' ? payload.FromFull : null;
  const fromEmail = normalizeAddress(fromFull ? asString(fromFull.Email) : asString(payload.From));
  const fromName =
    (fromFull ? asString(fromFull.Name) : '') || asString(payload.FromName) || fromEmail;

  const replyToRaw = asString(payload.ReplyTo) || headers.get('reply-to') || '';
  const replyTo = replyToRaw ? normalizeAddress(replyToRaw) : null;

  const subject = asString(payload.Subject);
  const dateRaw = asString(payload.Date);
  const parsedDate = dateRaw ? new Date(dateRaw) : new Date();
  const date = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;

  const unsubscribe = parseListUnsubscribe(headers.get('list-unsubscribe'));
  const listUnsubscribePost = (headers.get('list-unsubscribe-post') ?? '')
    .toLowerCase()
    .includes('one-click');

  const attachments = Array.isArray(payload.Attachments)
    ? payload.Attachments.filter((a) => a && typeof a === 'object').map((a) => ({
        name: asString(a.Name),
        contentType: asString(a.ContentType),
        contentLength: typeof a.ContentLength === 'number' ? a.ContentLength : 0,
      }))
    : [];

  return {
    htmlBody: asString(payload.HtmlBody),
    textBody: asString(payload.TextBody),
    headers,
    listUnsubscribeHttp: unsubscribe.http,
    listUnsubscribeMailto: unsubscribe.mailto,
    listUnsubscribePost,
    fromEmail,
    fromName,
    replyTo,
    toAddresses: collectRecipients(payload),
    envelopeRecipient: asString(payload.OriginalRecipient)
      ? normalizeAddress(asString(payload.OriginalRecipient))
      : null,
    subject,
    date,
    attachments,
    messageId: asString(payload.MessageID),
    contentHash: computeContentHash(subject, fromEmail, date),
  };
}
