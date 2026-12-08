import { randomBytes } from 'node:crypto';
import { promises as dnsPromises } from 'node:dns';

/**
 * Proving control of a domain.
 *
 * The whole point of this module is that it accepts **evidence**, never
 * assertion. A form submission, a social login and the sentence "I am the owner"
 * are all the same thing to it: nothing. An unverified claim flow is not a
 * feature with a gap in it, it is a way to hand one publisher's page to another.
 *
 * Two methods, because publishers differ in what they can reach. A writer on a
 * custom domain can add a TXT record; a writer on someone else's platform often
 * cannot, but does have an address at the domain. Both prove control of the
 * domain; neither proves anything else, and neither is allowed to.
 */

/** The TXT record name we look under, and its parent. */
export const CHALLENGE_SUBDOMAIN = '_nevarro-challenge';

/** The prefix a record must carry. Same shape as `google-site-verification=`. */
export const TOKEN_PREFIX = 'nevarro-site-verification=';

/**
 * 32 bytes of CSPRNG, base64url.
 *
 * Not derived from the domain, the email, a timestamp or a counter — anything
 * the claimant can influence or predict is a token they can forge. `randomBytes`
 * rather than `Math.random`, which is not a CSPRNG and has been the bug in this
 * exact kind of code many times.
 */
export function issueToken(): string {
  return randomBytes(32).toString('base64url');
}

/** How long a PENDING claim stays good for. */
export const CLAIM_TTL_HOURS = 72;

export function claimExpiry(now: Date = new Date()): Date {
  return new Date(now.getTime() + CLAIM_TTL_HOURS * 60 * 60 * 1000);
}

/**
 * A registrable-looking domain, lowercased, or `null`.
 *
 * Deliberately strict and deliberately NOT a URL parser. Accepting a URL would
 * mean accepting `https://evil.com@stratechery.com/`, `stratechery.com.evil.com`
 * and a userinfo-shaped string that reads as one domain and resolves as another.
 * The only thing allowed through is a bare hostname with at least one dot.
 */
export function normalizeDomain(input: string): string | null {
  const domain = input.trim().toLowerCase().replace(/\.$/, '');
  if (!domain || domain.length > 253) return null;
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(domain)) {
    return null;
  }
  // A single label ("localhost") is not a registrable domain, and a trailing
  // TLD-only string is not one either.
  if (domain.split('.').length < 2) return null;
  return domain;
}

/**
 * Is this address AT this domain?
 *
 * `user@stratechery.com` proves something about stratechery.com.
 * `stratechery.com@evil.com` proves something about evil.com, and reads like the
 * opposite at a glance — which is the entire reason this compares the part after
 * the LAST `@` and nothing else.
 *
 * Subdomains are rejected rather than accepted: `user@mail.stratechery.com` is
 * plausible and common, but anyone who can receive mail at a subdomain is not
 * necessarily the publisher, and this is the wrong place to be generous.
 */
export function emailIsAtDomain(email: string, domain: string): boolean {
  const at = email.lastIndexOf('@');
  if (at < 1) return false;
  const host = email
    .slice(at + 1)
    .trim()
    .toLowerCase()
    .replace(/\.$/, '');
  return host === domain;
}

/** Injectable so tests never depend on the internet, and so real DNS is real. */
export type TxtResolver = (hostname: string) => Promise<string[][]>;

export const systemTxtResolver: TxtResolver = (hostname) => dnsPromises.resolveTxt(hostname);

export interface DnsVerificationResult {
  ok: boolean;
  /** Why it failed, for the audit log. Never contains the token. */
  reason?: string;
}

/**
 * Does `domain` publish our token in DNS?
 *
 * Looks under `_nevarro-challenge.<domain>` first and the apex second, because
 * some DNS providers make a subdomain TXT record awkward and the apex is always
 * reachable. Either is proof: both require write access to the zone.
 *
 * **Compared whole, after trimming.** A `includes()` check would accept a record
 * that merely CONTAINS the token, and a TXT record is attacker-supplied on any
 * domain an attacker owns — so "contains" would let them pad our token into a
 * record on their own domain and prove nothing about the one being claimed.
 * Multi-string TXT records are joined first, because a long record is split into
 * 255-byte chunks by the protocol and arrives as an array.
 */
export async function verifyDnsToken(
  domain: string,
  token: string,
  resolveTxt: TxtResolver = systemTxtResolver,
): Promise<DnsVerificationResult> {
  const expected = `${TOKEN_PREFIX}${token}`;
  const names = [`${CHALLENGE_SUBDOMAIN}.${domain}`, domain];
  const errors: string[] = [];

  for (const name of names) {
    let records: string[][];
    try {
      records = await resolveTxt(name);
    } catch (err) {
      // NXDOMAIN on the challenge subdomain is the normal case, not an error.
      errors.push(`${name}: ${(err as NodeJS.ErrnoException).code ?? 'lookup failed'}`);
      continue;
    }
    for (const chunks of records) {
      if (chunks.join('').trim() === expected) return { ok: true };
    }
  }

  return {
    ok: false,
    reason: `no matching TXT record at ${names.join(' or ')} (${errors.join('; ') || 'records present but none matched'})`,
  };
}
