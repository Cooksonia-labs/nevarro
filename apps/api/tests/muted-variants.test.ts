import { describe, expect, it } from 'vitest';
import {
  MUTED_VARIANTS,
  isMutedVariant,
  matchesMutedVariant,
  type MutedVariantRule,
} from '../src/services/email/muted-variants.js';

/**
 * The matcher's job is to be *narrow*. Every test here is about something it
 * must refuse to do, because the cost of a false positive is a reader silently
 * not receiving the publication they subscribed to — and they would have no way
 * to tell that from the publisher skipping a day.
 */

type ParsedLike = Parameters<typeof matchesMutedVariant>[0];

function parsed(over: Partial<Record<string, unknown>> = {}): ParsedLike {
  const headers = new Map<string, string>((over.headers as [string, string][] | undefined) ?? []);
  return {
    subject: 'Edition',
    fromEmail: 'crew@morningbrew.com',
    fromName: 'Morning Brew',
    headers,
    ...('subject' in over ? { subject: over.subject } : {}),
    ...('fromEmail' in over ? { fromEmail: over.fromEmail } : {}),
    ...('fromName' in over ? { fromName: over.fromName } : {}),
  } as ParsedLike;
}

/** The rule we would arm once the variant's real headers are in hand. */
const SUBJECT_RULE: MutedVariantRule = {
  senderDomain: 'morningbrew.com',
  matchField: 'subject',
  pattern: /^1 Minute Morning Brew\b/i,
  reason: 'test rule',
};

const LIST_ID_RULE: MutedVariantRule = {
  senderDomain: 'morningbrew.com',
  matchField: 'listId',
  pattern: /^1 Minute Morning Brew\b/i,
  reason: 'test rule',
};

describe('the shipped table', () => {
  it('is empty, so nothing is suppressed until a rule is armed from real headers', () => {
    expect(MUTED_VARIANTS).toEqual([]);
    expect(matchesMutedVariant(parsed({ subject: '1 Minute Morning Brew' }))).toBeNull();
  });
});

describe('matching', () => {
  it('matches the variant on subject', () => {
    const hit = matchesMutedVariant(parsed({ subject: '1 Minute Morning Brew: Tuesday' }), [
      SUBJECT_RULE,
    ]);
    expect(hit).toBe(SUBJECT_RULE);
  });

  it('matches on List-ID, which is where an ESP names the product', () => {
    const hit = matchesMutedVariant(
      parsed({ headers: [['list-id', '1 Minute Morning Brew <1min.morningbrew.com>']] }),
      [LIST_ID_RULE],
    );
    expect(hit).toBe(LIST_ID_RULE);
  });

  it('reads List-ID case-insensitively, since header case is not normalised by senders', () => {
    // The parser lowercases header names into the Map; this pins that assumption
    // rather than trusting it, because a rule silently never firing looks
    // exactly like a publisher that stopped sending.
    const hit = matchesMutedVariant(
      parsed({ headers: [['list-id', '1 minute morning brew <1min.morningbrew.com>']] }),
      [LIST_ID_RULE],
    );
    expect(hit).toBe(LIST_ID_RULE);
  });
});

describe('what it must refuse to suppress', () => {
  it('leaves the real daily edition alone — the whole point of the domain+anchor pair', () => {
    expect(
      matchesMutedVariant(parsed({ subject: 'Morning Brew: markets wobble' }), [SUBJECT_RULE]),
    ).toBeNull();
    expect(
      matchesMutedVariant(
        parsed({ headers: [['list-id', 'Morning Brew Daily <daily.morningbrew.com>']] }),
        [LIST_ID_RULE],
      ),
    ).toBeNull();
  });

  it('does not reach across publishers — a substring domain is not a match', () => {
    // `notmorningbrew.com`.endsWith('morningbrew.com') is true. If the domain
    // gate were a substring or bare `endsWith` test, one publisher's rule would
    // silence another publisher's mail.
    const hit = matchesMutedVariant(
      parsed({ subject: '1 Minute Morning Brew', fromEmail: 'crew@notmorningbrew.com' }),
      [SUBJECT_RULE],
    );
    expect(hit).toBeNull();
  });

  it('applies to a subdomain of the rule domain, which is a real ESP sending pattern', () => {
    const hit = matchesMutedVariant(
      parsed({ subject: '1 Minute Morning Brew', fromEmail: 'crew@email.morningbrew.com' }),
      [SUBJECT_RULE],
    );
    expect(hit).toBe(SUBJECT_RULE);
  });

  it('never matches on an absent field, however permissive the pattern', () => {
    // "We could not read the field" and "the field identifies the variant" are
    // different claims. Only the second may suppress a reader's mail.
    const catchAll: MutedVariantRule = { ...LIST_ID_RULE, pattern: /.*/ };
    expect(matchesMutedVariant(parsed({ headers: [] }), [catchAll])).toBeNull();
  });

  it('ignores a message with no From domain at all', () => {
    const catchAll: MutedVariantRule = { ...SUBJECT_RULE, pattern: /.*/ };
    expect(matchesMutedVariant(parsed({ fromEmail: '' }), [catchAll])).toBeNull();
  });
});

describe('rule-author footguns', () => {
  it('is not made stateful by a /g pattern', () => {
    // `RegExp.test` advances `lastIndex` on a global regex, so a naive
    // implementation matches, then misses, then matches — suppressing every
    // other edition, which is far harder to diagnose than suppressing none.
    const globalRule: MutedVariantRule = { ...SUBJECT_RULE, pattern: /1 Minute/g };
    const msg = parsed({ subject: '1 Minute Morning Brew' });
    expect(matchesMutedVariant(msg, [globalRule])).toBe(globalRule);
    expect(matchesMutedVariant(msg, [globalRule])).toBe(globalRule);
    expect(matchesMutedVariant(msg, [globalRule])).toBe(globalRule);
  });

  it('isMutedVariant agrees with matchesMutedVariant', () => {
    const msg = parsed({ subject: '1 Minute Morning Brew' });
    expect(isMutedVariant(msg, [SUBJECT_RULE])).toBe(true);
    expect(isMutedVariant(parsed({ subject: 'Morning Brew' }), [SUBJECT_RULE])).toBe(false);
  });
});
