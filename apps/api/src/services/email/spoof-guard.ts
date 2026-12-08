/**
 * Sender-authentication verdicts for inbound mail.
 *
 * The ingest address is, functionally, a shared secret: anyone who learns it can
 * post mail into a user's inbox. SPF/DKIM/DMARC are what tell us the message
 * really came from the domain it claims — without that check, a subscription to
 * a trusted publisher is an open relay into someone's reading list.
 *
 * Pure and provider-agnostic. Adapters supply whatever their provider already
 * decided (SES's `receipt.*Verdict` fields are the cleanest of the three); when
 * they don't, we parse the RFC 8601 `Authentication-Results` header the
 * receiving MTA stamped on.
 *
 * On a `fail` the caller stores the row and stops — it does **not** return a
 * 4xx. A 4xx makes the provider retry the same spoof forever, and it tells a
 * spammer their probe was rejected, which is free reconnaissance.
 */

export type AuthResult = 'pass' | 'fail' | 'softfail' | 'neutral' | 'none' | 'unknown';

export interface InboundAuth {
  spf: AuthResult;
  dkim: AuthResult;
  dmarc: AuthResult;
  /** The domain DKIM actually signed for (`header.d=`), when stated. */
  dkimDomain: string | null;
  /** The raw header, kept for forensics on a disputed verdict. */
  raw: string | null;
}

export type AuthVerdict = 'pass' | 'suspect' | 'fail';

export const UNKNOWN_AUTH: InboundAuth = {
  spf: 'unknown',
  dkim: 'unknown',
  dmarc: 'unknown',
  dkimDomain: null,
  raw: null,
};

function normalizeResult(raw: string | undefined): AuthResult {
  switch ((raw ?? '').trim().toLowerCase()) {
    case 'pass':
      return 'pass';
    case 'fail':
    case 'permerror':
      return 'fail';
    case 'softfail':
      return 'softfail';
    case 'neutral':
    case 'temperror':
      return 'neutral';
    case 'none':
      return 'none';
    default:
      return 'unknown';
  }
}

/**
 * Parse an `Authentication-Results` header, e.g.
 * `mx.example.com; dkim=pass header.d=stratechery.com; spf=pass smtp.mailfrom=…; dmarc=pass`
 */
export function parseAuthenticationResults(headerValue: string | null | undefined): InboundAuth {
  if (!headerValue) return UNKNOWN_AUTH;

  const spf = /\bspf\s*=\s*([a-z]+)/i.exec(headerValue);
  const dkim = /\bdkim\s*=\s*([a-z]+)/i.exec(headerValue);
  const dmarc = /\bdmarc\s*=\s*([a-z]+)/i.exec(headerValue);
  const dkimDomain = /header\.d\s*=\s*([^\s;]+)/i.exec(headerValue);

  return {
    spf: normalizeResult(spf?.[1]),
    dkim: normalizeResult(dkim?.[1]),
    dmarc: normalizeResult(dmarc?.[1]),
    dkimDomain: dkimDomain?.[1]?.toLowerCase().replace(/^"|"$/g, '') ?? null,
    raw: headerValue,
  };
}

/**
 * The registrable-ish domain: last two labels.
 *
 * **Not an alignment or matching primitive.** It is kept for callers that want a
 * coarse grouping key, and its own docstring used to claim that treating
 * `co.uk` pairs as equal "only ever downgrades a `pass` to a `suspect`, never
 * the reverse". That was wrong in both places it mattered:
 *
 * - here, `registrableDomain('evil.co.uk') === registrableDomain('thetimes.co.uk')`
 *   made an attacker's own DKIM key *aligned* with a forged `From:`, upgrading a
 *   spoof to `pass` — the exact reverse of the claim;
 * - in `sender-binding.ts`, which reused it to decide whether a sending domain
 *   *matches* a subscription, where folding grants rather than refuses.
 *
 * Both now use `domainsRelated` instead. F-16/F-17 in SECURITY-REVIEW.md.
 */
export function registrableDomain(address: string): string {
  const at = address.lastIndexOf('@');
  const host = (at === -1 ? address : address.slice(at + 1)).toLowerCase().replace(/\.$/, '');
  const labels = host.split('.');
  return labels.length <= 2 ? host : labels.slice(-2).join('.');
}

/** The host part of an address (or a bare host), lowercased, no trailing dot. */
export function hostOfAddress(address: string): string {
  const at = address.lastIndexOf('@');
  return (at === -1 ? address : address.slice(at + 1)).toLowerCase().replace(/\.$/, '');
}

/**
 * Are these two hosts the same domain, or one a subdomain of the other?
 *
 * This is the question the fold was being asked and answering wrongly. It needs
 * no public-suffix data because it never merges two names into a shared key —
 * it only asks whether one *contains* the other, which is a fact about the
 * names themselves:
 *
 *   morningbrew.com      ~ morningbrew.com        same
 *   mail.morningbrew.com ~ morningbrew.com        subdomain of
 *   evil.co.uk           ~ thetimes.co.uk         NOT related
 *   evil.com.au          ~ thedailyaus.com.au     NOT related
 *
 * The last two are what the fold got wrong, and they are real catalog entries.
 *
 * Note this is deliberately *not* symmetric-blind: callers that care which side
 * is more specific — a publisher's own sending subdomain versus a shared
 * platform apex — use `subdomainDirection` instead.
 */
export function domainsRelated(a: string, b: string): boolean {
  const x = hostOfAddress(a);
  const y = hostOfAddress(b);
  if (!x || !y) return false;
  return x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`);
}

/**
 * Reduce the three signals to one decision.
 *
 * - **fail** — DMARC failed, or both SPF and DKIM failed. Either way the domain
 *   owner's own policy says this isn't them.
 * - **pass** — DMARC passed, or DKIM passed *and* signed for the sending
 *   domain. DKIM alignment matters: a valid signature from some other domain
 *   proves only that *someone* signed it.
 * - **suspect** — everything else, including "we have no information". Suspect
 *   mail is still ingested (a missing header is usually a quirky forwarder, not
 *   an attack) but it is never allowed to *create* trust: it can't promote a
 *   subscription to active, and it can't mint a sender that doesn't exist yet.
 */
export function verdictFor(auth: InboundAuth, fromEmail: string): AuthVerdict {
  if (auth.dmarc === 'fail') return 'fail';
  if (auth.spf === 'fail' && auth.dkim === 'fail') return 'fail';

  if (auth.dmarc === 'pass') return 'pass';
  if (auth.dkim === 'pass' && auth.dkimDomain) {
    // Relaxed alignment, but by containment rather than by folding to two
    // labels. `d=mail.publisher.com` signing `From: publisher.com` is a real
    // and common ESP shape and stays aligned; `d=evil.co.uk` signing
    // `From: crew@thetimes.co.uk` does not, where the fold said it did.
    if (domainsRelated(auth.dkimDomain, fromEmail)) return 'pass';
  }

  return 'suspect';
}

/** Build an `InboundAuth` from provider-supplied verdicts (SES, Mailgun). */
export function authFromProviderVerdicts(input: {
  spf?: string | undefined;
  dkim?: string | undefined;
  dmarc?: string | undefined;
  dkimDomain?: string | null | undefined;
  raw?: string | null | undefined;
}): InboundAuth {
  return {
    spf: normalizeResult(input.spf),
    dkim: normalizeResult(input.dkim),
    dmarc: normalizeResult(input.dmarc),
    dkimDomain: input.dkimDomain?.toLowerCase() ?? null,
    raw: input.raw ?? null,
  };
}
