/**
 * Muted variants: publisher mail we store but never show.
 *
 * Some publishers send more than one product from the same address. A reader who
 * wants the daily does not necessarily want the abridged spin-off, and there is
 * no catalog row to unsubscribe from because the variant is not a separate
 * publication — it is the same sender putting a different thing in the envelope.
 *
 * So this is an ingestion-time content filter, and it **suppresses rather than
 * discards**. The `RawInboundEmail` row and the `NewsletterIssue` row are both
 * written in full; the edition is simply flagged, and the three read seams
 * (inbox, search, digest) exclude it. Deleting publisher mail is irreversible and
 * buys nothing — a mistaken rule would destroy editions we cannot re-fetch,
 * whereas a mistaken flag is one `UPDATE` away from being undone.
 *
 * A table rather than a branch. The first request for this was one publisher; a
 * publisher-specific `if` in the ingestion path is how the second request makes
 * it unmaintainable. Rules are data, and adding one is a line in `MUTED_VARIANTS`.
 *
 * ## The domain gate is the safety property
 *
 * Every rule is scoped to `senderDomain` and the domain is checked *first*. A
 * pattern can only ever silence mail from the publisher it was written for, so a
 * sloppy subject regex costs that publisher's readers a missing edition — it can
 * never reach across and suppress somebody else's daily. That containment is the
 * whole reason the field exists; do not add a rule with a wildcard domain.
 */

import type { ParsedEmail } from './mime-parser.js';

/**
 * Which part of the message a rule reads.
 *
 * `listId` is the strongest signal when a publisher sets it — ESPs give each
 * product its own list, so `List-ID` names the variant directly rather than
 * inferring it from prose. It is only available **at ingest**: `List-ID` is
 * never persisted to a column, it survives only inside
 * `RawInboundEmail.rawPayload.Headers[]`, and `NewsletterIssue` carries no
 * sender address or list identity at all. A rule keyed on `listId` therefore
 * cannot be applied retroactively to editions already stored.
 */
export type MuteMatchField = 'subject' | 'listId' | 'fromName';

export interface MutedVariantRule {
  /**
   * The publisher this rule may act on, matched against the `From:` domain as
   * exact-or-subdomain. Never a substring: `morningbrew.com` must not match
   * `notmorningbrew.com`.
   */
  senderDomain: string;
  matchField: MuteMatchField;
  /**
   * Tested against the chosen field. Anchor it. A bare `/brief/` will match the
   * daily as readily as the variant, and the daily is the edition readers came
   * for.
   */
  pattern: RegExp;
  /** Why this exists, for whoever reads the table in a year. */
  reason: string;
}

/**
 * The armed rules.
 *
 * **Deliberately empty.** The mechanism ships without a pattern because arming
 * one requires seeing the variant's real headers, and a guessed pattern that is
 * too loose suppresses the publisher's daily — the exact failure this file is
 * built to avoid. Add a rule only from an actual message, not from the name of
 * the product.
 *
 * A rule looks like this once you have one in front of you:
 *
 * ```ts
 * {
 *   senderDomain: 'morningbrew.com',
 *   matchField: 'listId',
 *   pattern: /^1 Minute Morning Brew\b/i,
 *   reason: 'Abridged spin-off; readers subscribed to the daily.',
 * }
 * ```
 */
export const MUTED_VARIANTS: MutedVariantRule[] = [];

/** Exact-or-subdomain. `sub.example.com` matches `example.com`; `notexample.com` does not. */
function domainMatches(fromDomain: string, senderDomain: string): boolean {
  if (!fromDomain || !senderDomain) return false;
  const from = fromDomain.toLowerCase();
  const want = senderDomain.toLowerCase();
  return from === want || from.endsWith(`.${want}`);
}

function fromDomainOf(parsed: Pick<ParsedEmail, 'fromEmail'>): string {
  const at = (parsed.fromEmail ?? '').lastIndexOf('@');
  return at === -1
    ? ''
    : parsed.fromEmail
        .slice(at + 1)
        .trim()
        .toLowerCase();
}

function fieldValue(parsed: ParsedEmail, field: MuteMatchField): string {
  switch (field) {
    case 'subject':
      return parsed.subject ?? '';
    case 'fromName':
      return parsed.fromName ?? '';
    case 'listId':
      return parsed.headers?.get('list-id') ?? '';
  }
}

/**
 * `RegExp.test` advances `lastIndex` on a `g`/`y` regex, so the same rule would
 * match, then miss, then match again across successive messages. Rule authors
 * should not have to know that, so a stateful flag is stripped rather than
 * rejected.
 */
function test(pattern: RegExp, value: string): boolean {
  if (!pattern.global && !pattern.sticky) return pattern.test(value);
  const flags = pattern.flags.replace(/[gy]/g, '');
  return new RegExp(pattern.source, flags).test(value);
}

/**
 * The first rule that matches, or `null`.
 *
 * Never matches on an absent field: a message with no `List-ID` is not muted by
 * a `listId` rule, however permissive its pattern. "We could not read the field"
 * and "the field says this is the variant" are different claims, and only the
 * second may suppress a reader's mail.
 *
 * @param rules injectable so tests can exercise the mechanism without arming a
 *   pattern in production.
 */
export function matchesMutedVariant(
  parsed: ParsedEmail,
  rules: readonly MutedVariantRule[] = MUTED_VARIANTS,
): MutedVariantRule | null {
  if (rules.length === 0) return null;
  const fromDomain = fromDomainOf(parsed);
  if (!fromDomain) return null;

  for (const rule of rules) {
    if (!domainMatches(fromDomain, rule.senderDomain)) continue;
    const value = fieldValue(parsed, rule.matchField);
    if (!value) continue;
    if (test(rule.pattern, value)) return rule;
  }
  return null;
}

/** Convenience for call sites that only need the boolean. */
export function isMutedVariant(
  parsed: ParsedEmail,
  rules: readonly MutedVariantRule[] = MUTED_VARIANTS,
): boolean {
  return matchesMutedVariant(parsed, rules) !== null;
}
