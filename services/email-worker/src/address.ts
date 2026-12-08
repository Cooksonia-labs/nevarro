/**
 * Address arithmetic for inbound recipients.
 *
 * `normalizeInboundAddress` is a deliberate transcription of the API's
 * `apps/api/src/services/accounts/inbound-address.ts`, not a reimplementation.
 * The API is the authority on what an address means; if the two ever disagree,
 * the worker logs a token that resolves to nothing and the disagreement is
 * invisible. Keep them in step.
 *
 * Nothing here decides whether mail is accepted. See `src/index.ts` for why
 * the recipient is observational only.
 */

/**
 * Minted addresses look like `u-XXXXXXXX@in.nevarroapp.com`, where the token is
 * 8 characters drawn from `A-Za-z0-9-_`.
 *
 * The alphabet contains both `-` and `_`, so a token can itself hold either.
 * That is why the token is everything after the leading `u-` rather than the
 * result of splitting the local part on a separator — `u-a-b_c12` is one valid
 * token, not a delimited structure.
 */
const ADDRESS_TOKEN_PREFIX = 'u-';
const ADDRESS_TOKEN_LENGTH = 8;
const ADDRESS_TOKEN_PATTERN = new RegExp(`^[A-Za-z0-9_-]{${ADDRESS_TOKEN_LENGTH}}$`);

/**
 * Reduce a recipient as it appeared in a mail header to the form the API stores
 * in `account_addresses.address`.
 *
 * Three things happen, and each one exists because real mail does it:
 *   - `Display Name <addr>` — headers carry the angle-bracket form.
 *   - `+tag` — a per-source alias (`u-XXXX+stratechery@…`) belongs to the
 *     account that owns the bare address. Everything from the first `+` in the
 *     local part is dropped.
 *   - case — the domain is routinely rewritten by relays.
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

/**
 * The account token inside a recipient, or null if there isn't one.
 *
 * Null is an ordinary answer, not an error: under `INGEST_MODE=master` — the
 * API's shipped default — editions arrive at one shared address that carries no
 * per-user token at all, and routing happens by sender instead.
 *
 * Tokens are minted mixed-case but stored case-insensitively (`citext`), and
 * `normalizeInboundAddress` lowercases. The returned token is therefore
 * lowercase and is only ever used for logging.
 */
export function extractAddressToken(raw: string | null | undefined): string | null {
  const normalized = normalizeInboundAddress(raw);
  if (!normalized) return null;

  const at = normalized.lastIndexOf('@');
  const localPart = normalized.slice(0, at);
  if (!localPart.startsWith(ADDRESS_TOKEN_PREFIX)) return null;

  const token = localPart.slice(ADDRESS_TOKEN_PREFIX.length);
  return ADDRESS_TOKEN_PATTERN.test(token) ? token : null;
}

/** The domain half of an address, for logging a sender without logging a person. */
export function addressDomain(raw: string | null | undefined): string | null {
  const normalized = normalizeInboundAddress(raw);
  if (!normalized) return null;
  return normalized.slice(normalized.lastIndexOf('@') + 1);
}
