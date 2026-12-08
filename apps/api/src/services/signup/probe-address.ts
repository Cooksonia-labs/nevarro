/**
 * Nevarro-owned probe addresses, and the one predicate that recognises them.
 *
 * A probe address exists so we can subscribe *ourselves* to a publication and
 * watch what arrives — that is how a derived recipe stops being a guess. Its
 * mail validates a recipe and refreshes catalog metadata. It is **never** shown
 * to a reader, never fanned out, and never anyone's copy of an edition.
 *
 * ## Why this is a hard boundary and not a convention
 *
 * Under the shipped default `INGEST_MODE=master`, mail that resolves to no
 * account is **not** discarded. It is stored as one global issue keyed by sender
 * and fanned out to every user subscribed to that sender. That is correct for an
 * edition Nevarro carries for everyone, and catastrophic for a probe: a probe
 * subscription's edition would be delivered to real readers who never signed up
 * for it, which is precisely the redistribution the architecture forbids.
 *
 * So probe mail has to be intercepted *before* routing, in the same place and
 * for the same reason the `.eml` import hazard is handled — see
 * `processRawInboundEmail`.
 *
 * ## Address shape
 *
 * `probe-signup+<slug>@<inbound-domain>`, using RFC 5233 subaddressing so one
 * routing rule covers every publication. The `+<slug>` identifies which
 * publication the mail is evidence about.
 *
 * Reader addresses are minted as `u-XXXXXXXX` and can never collide with this
 * prefix — asserted by a test, because the whole guard rests on it.
 */

/** The local-part prefix that marks an address as ours-for-testing. */
export const PROBE_LOCAL_PREFIX = 'probe-signup';

/** Classification written to `RawInboundEmail` for probe mail. */
export const PROBE_CLASSIFICATION = 'probe';

/**
 * Reduce a recipient as it appeared in a header or envelope to a bare address.
 * Deliberately mirrors the worker's `normalizeInboundAddress` rather than
 * importing it — that module lives in the Cloudflare worker, outside this
 * workspace.
 */
function bareAddress(raw: string): string {
  let value = raw.trim();
  const open = value.lastIndexOf('<');
  const close = value.lastIndexOf('>');
  if (open !== -1 && close > open) value = value.slice(open + 1, close).trim();
  return value.toLowerCase();
}

/**
 * Is this address one of ours, held for probing?
 *
 * Matches on the local part only, and matches the bare form as well as any
 * `+tag`. Deliberately **not** scoped to a specific domain: being over-inclusive
 * here fails safe (mail is stored but never ingested), while being
 * under-inclusive fails open (a probe edition reaches real readers).
 */
export function isProbeAddress(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const addr = bareAddress(raw);
  const at = addr.lastIndexOf('@');
  if (at <= 0) return false;
  const local = addr.slice(0, at);
  return local === PROBE_LOCAL_PREFIX || local.startsWith(`${PROBE_LOCAL_PREFIX}+`);
}

/** True when any recipient on the message is a probe address. */
export function hasProbeRecipient(
  envelopeRecipient: string | null | undefined,
  headerRecipients: readonly string[] | null | undefined,
): boolean {
  if (isProbeAddress(envelopeRecipient)) return true;
  return (headerRecipients ?? []).some(isProbeAddress);
}

/** The publication slug a probe address is carrying, or null for the bare form. */
export function probeSlug(raw: string | null | undefined): string | null {
  if (!isProbeAddress(raw)) return null;
  const addr = bareAddress(raw as string);
  const local = addr.slice(0, addr.lastIndexOf('@'));
  const plus = local.indexOf('+');
  return plus === -1 ? null : local.slice(plus + 1) || null;
}

/**
 * Flatten a catalog domain into the tag used in a probe address.
 *
 * Exported because verification has to run the *same* function to match a slug
 * back to the publication it was minted for. Two copies would drift, and the
 * failure would be silent: probe mail that no longer attributes to any
 * publication simply stops counting as evidence.
 */
export function probeSlugFor(domain: string): string {
  return domain
    .toLowerCase()
    .replace(/\.(com|net|org|co|dev|email|io)$/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Build the probe address for a publication. */
export function probeAddressFor(slug: string, inboundDomain: string): string {
  return `${PROBE_LOCAL_PREFIX}+${probeSlugFor(slug)}@${inboundDomain}`;
}
