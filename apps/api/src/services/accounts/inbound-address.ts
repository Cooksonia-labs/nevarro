import { customAlphabet } from 'nanoid';

/**
 * Address arithmetic for account inbound addresses. Pure — no Prisma, no
 * config lookups — so the canonicalization rules can be unit-tested against
 * the ugly inputs real mail actually carries.
 */

const ADDRESS_ID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const ADDRESS_ID_LENGTH = 8;

const generateId = customAlphabet(ADDRESS_ID_ALPHABET, ADDRESS_ID_LENGTH);

/** A fresh random local-part token. Not a credential — an identifier. */
export function generateAddressToken(): string {
  return generateId();
}

export function formatInboundAddress(token: string, domain: string): string {
  return `u-${token}@${domain}`;
}

/**
 * Every domain inbound addresses have ever been minted on.
 *
 * `config.INBOUND_DOMAIN` is the domain the *next* address will use; addresses
 * already in the wild span more than one, because accounts predating the
 * Nevarro rename still hold `@in.flimsi.app`.
 *
 * **Never use this as a routing filter.** Validating a recipient's domain
 * against any list breaks delivery for every account not on it, and the
 * resolver deliberately matches on the stored address instead — see the
 * `INBOUND_DOMAIN` comment in `config.ts`. This exists for the opposite
 * direction: asserting that a delivery address has *not* leaked into a
 * response, where checking only the current domain would miss a legacy one
 * entirely.
 */
export const INBOUND_ADDRESS_DOMAINS: readonly string[] = ['in.nevarroapp.com', 'in.flimsi.app'];

/** True if `value` contains an address on any domain we have ever minted on. */
export function containsInboundAddress(value: string): boolean {
  return INBOUND_ADDRESS_DOMAINS.some((domain) => value.includes(`@${domain}`));
}

const ADDRESS_TOKEN_PREFIX = 'u-';
const ADDRESS_TOKEN_PATTERN = new RegExp(`^[A-Za-z0-9_-]{${ADDRESS_ID_LENGTH}}$`);

/**
 * The account token out of a delivery address, or null when there isn't one.
 *
 * This is the safe half of a recipient: it identifies an account without
 * putting a subscriber's mailbox into a log line or an operator response.
 * Null is the *ordinary* case under `INGEST_MODE=master`, where mail arrives
 * at a shared ingest address that belongs to no account — so a null here is
 * silence, not an error.
 *
 * `services/email-worker/src/address.ts` carries a deliberate transcription of
 * this; that file names this module as the authority, so changes start here.
 */
export function extractAddressToken(raw: string | null | undefined): string | null {
  const normalized = normalizeInboundAddress(raw);
  if (!normalized) return null;
  const localPart = normalized.slice(0, normalized.lastIndexOf('@'));
  if (!localPart.startsWith(ADDRESS_TOKEN_PREFIX)) return null;
  const token = localPart.slice(ADDRESS_TOKEN_PREFIX.length);
  return ADDRESS_TOKEN_PATTERN.test(token) ? token : null;
}

/** The domain half of an address. Safe to log — it names a host, not a person. */
export function addressDomain(raw: string | null | undefined): string | null {
  const normalized = normalizeInboundAddress(raw);
  if (!normalized) return null;
  return normalized.slice(normalized.lastIndexOf('@') + 1) || null;
}

/**
 * Reduce a recipient as it appeared in a mail header to the form stored in
 * `account_addresses.address`.
 *
 * Three things happen, and each one exists because real mail does it:
 *   - `Display Name <addr>` — headers carry the angle-bracket form.
 *   - `+tag` — a per-source alias (`u-XXXX+stratechery@…`) must resolve to the
 *     account that owns the bare address. Everything from the first `+` in the
 *     local part is dropped.
 *   - case — the domain is routinely rewritten by relays.
 *
 * Case folding is belt-and-braces: the column is `citext`, so the unique index
 * already matches case-insensitively. The tag strip is the part the database
 * cannot do for us, which is why every lookup must come through here rather
 * than querying a raw header value.
 *
 * Returns null for anything that isn't addressable.
 */
export function normalizeInboundAddress(raw: string | null | undefined): string | null {
  if (!raw) return null;

  let value = raw.trim();

  // `Display Name <user@example.com>` → `user@example.com`
  const open = value.lastIndexOf('<');
  const close = value.lastIndexOf('>');
  if (open !== -1 && close > open) {
    value = value.slice(open + 1, close).trim();
  }

  const at = value.lastIndexOf('@');
  if (at <= 0 || at === value.length - 1) return null;

  const localPart = value.slice(0, at);
  const domain = value.slice(at + 1);
  // Everything from the first `+` onward is the tag, not the mailbox.
  const base = localPart.split('+')[0];
  if (!base) return null;

  return `${base}@${domain}`.toLowerCase();
}
