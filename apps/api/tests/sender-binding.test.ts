import { describe, expect, it } from 'vitest';
import {
  bindingReason,
  chooseSenderBinding,
  listIdHost,
  parseBoundHost,
  type BindingCandidate,
} from '../src/services/email/sender-binding.js';

/**
 * The pure gates. Every refusal is a named value, so a test can assert *which*
 * gate fired rather than that the answer was falsy — the difference between
 * "not subscribed" and "already finished" matters when reading a log.
 */

function candidate(over: Partial<BindingCandidate> = {}): BindingCandidate {
  return {
    id: 'sub_1',
    userId: 'user_1',
    senderId: 'sender_1',
    sourceId: 'source_1',
    subscribeState: 'VERIFYING',
    status: 'ACTIVE',
    provisionState: 'PENDING',
    ingestAddress: 'u-abc12345+morningbrew@in.nevarroapp.com',
    priorBoundHosts: [],
    source: { domain: 'morningbrew.com', platform: null },
    sender: { domain: 'morningbrew.com' },
    ...over,
  };
}

describe('chooseSenderBinding', () => {
  it('binds an exact host match', () => {
    const verdict = chooseSenderBinding('crew@morningbrew.com', [candidate()]);
    expect(verdict.bound).toBe(true);
    if (!verdict.bound) return;
    expect(verdict.subscription.id).toBe('sub_1');
    expect(verdict.evidence.matchKind).toBe('host');
    expect(verdict.evidence.matchedDomain).toBe('morningbrew.com');
  });

  it('binds a subdomain sender to its registrable publication domain', () => {
    // `email.morningbrew.com` is the publisher, not a lookalike.
    const verdict = chooseSenderBinding('crew@email.morningbrew.com', [candidate()]);
    expect(verdict.bound).toBe(true);
    if (!verdict.bound) return;
    expect(verdict.evidence.matchKind).toBe('registrable');
  });

  it.each([
    ['notmorningbrew.com', 'a prefixed lookalike'],
    ['morningbrew.com.evil.co', 'the publication as a subdomain of an attacker domain'],
    ['morningbrew.com.co', 'a different registrable domain that contains the publication'],
    ['brew.com', 'a shorter substring'],
  ])('refuses %s (%s)', (host) => {
    const verdict = chooseSenderBinding(`x@${host}`, [candidate()]);
    expect(verdict).toEqual({ bound: false, reason: 'no_domain_match' });
  });

  it.each([['ACTIVE'], ['LAPSED'], ['NEEDS_HUMAN'], ['CANCELLED']])(
    'refuses a %s subscription: nothing is in flight',
    (subscribeState) => {
      const verdict = chooseSenderBinding('crew@morningbrew.com', [candidate({ subscribeState })]);
      expect(verdict).toEqual({ bound: false, reason: 'no_pending_subscription' });
    },
  );

  it('refuses a row that predates the state machine', () => {
    const verdict = chooseSenderBinding('crew@morningbrew.com', [
      candidate({ subscribeState: null }),
    ]);
    expect(verdict).toEqual({ bound: false, reason: 'no_pending_subscription' });
  });

  it('distinguishes "not subscribed" from "nothing in flight"', () => {
    expect(chooseSenderBinding('x@elsewhere.com', [candidate()])).toEqual({
      bound: false,
      reason: 'no_domain_match',
    });
    expect(
      chooseSenderBinding('crew@morningbrew.com', [candidate({ subscribeState: 'ACTIVE' })]),
    ).toEqual({ bound: false, reason: 'no_pending_subscription' });
  });

  it('refuses when two in-flight subscriptions share a registrable domain', () => {
    const verdict = chooseSenderBinding('posts@substack.com', [
      candidate({ id: 'a', source: { domain: 'alpha.substack.com', platform: 'substack' } }),
      candidate({ id: 'b', source: { domain: 'beta.substack.com', platform: 'substack' } }),
    ]);
    expect(verdict).toEqual({ bound: false, reason: 'platform_needs_list_id' });
  });

  it('prefers the exact host over a registrable-domain sibling', () => {
    const verdict = chooseSenderBinding('posts@alpha.substack.com', [
      candidate({ id: 'a', source: { domain: 'alpha.substack.com', platform: 'substack' } }),
      candidate({ id: 'b', source: { domain: 'beta.substack.com', platform: 'substack' } }),
    ]);
    expect(verdict.bound).toBe(true);
    if (!verdict.bound) return;
    expect(verdict.subscription.id).toBe('a');
    expect(verdict.evidence.matchKind).toBe('host');
  });

  it('falls back to the sender domain when the subscription has no catalog row', () => {
    const verdict = chooseSenderBinding('crew@morningbrew.com', [
      candidate({ source: null, sender: { domain: 'morningbrew.com' } }),
    ]);
    expect(verdict.bound).toBe(true);
  });

  it.each([[''], [null], [undefined], ['crew@localhost'], ['not-an-address']])(
    'refuses %s as a sender address',
    (fromEmail) => {
      const verdict = chooseSenderBinding(fromEmail as string | null, [candidate()]);
      expect(verdict).toEqual({ bound: false, reason: 'no_sender_domain' });
    },
  );

  // A row ingestion created from arriving mail carries no alias. Binding mail
  // to it would be circular, and in production one such duplicate was blocking
  // the real delivery by making the match ambiguous.
  it('refuses a subscription ingestion created, which we never signed up for', () => {
    const verdict = chooseSenderBinding('crew@morningbrew.com', [
      candidate({ ingestAddress: null, sourceId: null, source: null }),
    ]);
    expect(verdict).toEqual({ bound: false, reason: 'no_requested_subscription' });
  });

  it('picks the tapped subscription over the duplicate ingestion made', () => {
    // The exact production shape on 2026-09-03.
    const verdict = chooseSenderBinding('crew@morningbrew.com', [
      candidate({ id: 'tapped', subscribeState: 'RUNG_DOWN' }),
      candidate({
        id: 'ingestion-born',
        subscribeState: 'REQUESTED',
        ingestAddress: null,
        sourceId: null,
        source: null,
        sender: { domain: 'morningbrew.com' },
      }),
    ]);
    expect(verdict.bound).toBe(true);
    if (!verdict.bound) return;
    expect(verdict.subscription.id).toBe('tapped');
  });

  it('distinguishes "never asked" from "nothing in flight"', () => {
    expect(
      chooseSenderBinding('crew@morningbrew.com', [candidate({ ingestAddress: null })]),
    ).toEqual({ bound: false, reason: 'no_requested_subscription' });
    expect(
      chooseSenderBinding('crew@morningbrew.com', [candidate({ subscribeState: 'ACTIVE' })]),
    ).toEqual({ bound: false, reason: 'no_pending_subscription' });
  });

  // ── condition 3: the prior-binding alternative ─────────────────────────
  it('binds a terminal subscription that was bound to this host before', () => {
    const verdict = chooseSenderBinding('crew@morningbrew.com', [
      candidate({ subscribeState: 'ACTIVE', priorBoundHosts: ['morningbrew.com'] }),
    ]);
    expect(verdict.bound).toBe(true);
  });

  it('does not bind a terminal subscription with no prior binding', () => {
    const verdict = chooseSenderBinding('crew@morningbrew.com', [
      candidate({ subscribeState: 'ACTIVE', priorBoundHosts: [] }),
    ]);
    expect(verdict).toEqual({ bound: false, reason: 'no_pending_subscription' });
  });

  it('does not let a binding to one host admit a lookalike', () => {
    const verdict = chooseSenderBinding('crew@notmorningbrew.com', [
      candidate({
        subscribeState: 'ACTIVE',
        priorBoundHosts: ['morningbrew.com'],
        source: { domain: 'notmorningbrew.com', platform: null },
      }),
    ]);
    expect(verdict).toEqual({ bound: false, reason: 'no_pending_subscription' });
  });

  // ── the revocation gate ────────────────────────────────────────────────
  it.each([
    ['status UNSUBSCRIBED', { status: 'UNSUBSCRIBED' }],
    ['provisionState CANCELLED', { provisionState: 'CANCELLED' }],
  ])('refuses a revoked subscription (%s), even with a prior binding', (_label, over) => {
    const verdict = chooseSenderBinding('crew@morningbrew.com', [
      candidate({ subscribeState: 'ACTIVE', priorBoundHosts: ['morningbrew.com'], ...over }),
    ]);
    expect(verdict).toEqual({ bound: false, reason: 'revoked_subscription' });
  });

  // ── shared platforms: List-ID carries the publication identity ─────────
  describe('a shared sending platform', () => {
    /** Two Substack publications held by one reader — the common case. */
    const twoSubstacks = () => [
      candidate({ id: 'alpha', source: { domain: 'alpha.substack.com', platform: 'substack' } }),
      candidate({ id: 'beta', source: { domain: 'beta.substack.com', platform: 'substack' } }),
    ];

    // Measured: tests/fixtures/eml/substack-newsletter.eml sends
    // `From: "Stratechery by Ben Thompson" <stratechery@substack.com>` with
    // `List-ID: Stratechery <stratechery.substack.com>`.
    it('refuses without a List-ID, because From: names only the platform', () => {
      expect(chooseSenderBinding('alpha@substack.com', twoSubstacks())).toEqual({
        bound: false,
        reason: 'platform_needs_list_id',
      });
    });

    it('binds the right publication when List-ID names it', () => {
      const verdict = chooseSenderBinding(
        'alpha@substack.com',
        twoSubstacks(),
        'Alpha <alpha.substack.com>',
      );
      expect(verdict.bound).toBe(true);
      if (!verdict.bound) return;
      expect(verdict.subscription.id).toBe('alpha');
      expect(verdict.evidence.matchKind).toBe('list-id');
    });

    it('binds the other one just as readily', () => {
      const verdict = chooseSenderBinding(
        'beta@substack.com',
        twoSubstacks(),
        'Beta <beta.substack.com>',
      );
      expect(verdict.bound).toBe(true);
      if (!verdict.bound) return;
      expect(verdict.subscription.id).toBe('beta');
    });

    // The security property: List-ID narrows, it never authorizes.
    it('cannot reach a publication the sending domain does not match', () => {
      const verdict = chooseSenderBinding(
        'someone@evil.com',
        twoSubstacks(),
        'Alpha <alpha.substack.com>',
      );
      expect(verdict).toEqual({ bound: false, reason: 'no_domain_match' });
    });

    // Found by `binding-catalog-universality.test.ts`, and it contradicted my
    // first guess at the ordering. `newsletter.pragmaticengineer.com` mails from
    // the apex `pragmaticengineer.com` — which is itself a separate publication
    // in the catalog. The exact host match is real and points at the wrong row.
    it('outranks an exact host match, because From: names the infrastructure', () => {
      const verdict = chooseSenderBinding(
        'hello@pragmaticengineer.com',
        [
          candidate({
            id: 'apex',
            source: { domain: 'pragmaticengineer.com', platform: null },
          }),
          candidate({
            id: 'newsletter',
            source: { domain: 'newsletter.pragmaticengineer.com', platform: null },
          }),
        ],
        'The Pragmatic Engineer <newsletter.pragmaticengineer.com>',
      );
      expect(verdict.bound).toBe(true);
      if (!verdict.bound) return;
      expect(verdict.subscription.id).toBe('newsletter');
      expect(verdict.evidence.matchKind).toBe('list-id');
    });

    // The security property, exercised where it can actually fire.
    //
    // The `evil.com` case above returns `no_domain_match` *before* the List-ID
    // code runs, so it proves nothing about the narrowing guard — a mutation
    // that let List-ID select from every candidate rather than from the
    // domain-matched ones left that test green. This one gets past the From:
    // gate first, which is the only place the guard matters.
    it('cannot pull in a publication the sending domain does not match', () => {
      const verdict = chooseSenderBinding(
        'alpha@substack.com',
        [
          candidate({
            id: 'alpha',
            source: { domain: 'alpha.substack.com', platform: 'substack' },
          }),
          // Same reader, unrelated publisher. The From: domain has nothing to
          // do with it, so a List-ID naming it must not reach it.
          candidate({ id: 'elsewhere', source: { domain: 'elsewhere.test', platform: null } }),
        ],
        'Elsewhere <elsewhere.test>',
      );
      // The security property is unchanged and is what this test is for: a
      // `List-ID` naming a publication the sending domain does not match cannot
      // reach it. What changed is the fallback — the `From:` domain here is a
      // platform apex, so with the named publication out of reach nothing
      // identifies which Substack this is, and guessing the one remaining
      // candidate is exactly F-16.
      expect(verdict).toEqual({ bound: false, reason: 'platform_needs_list_id' });
      expect(verdict.bound).toBe(false);
    });

    // A List-ID that names two of the reader's rows decides nothing. Not
    // hypothetical: production holds two subscriptions for one publication —
    // the tapped row and the one ingestion minted — and both can carry the
    // same catalogued domain.
    it('refuses when List-ID names more than one of the reader’s subscriptions', () => {
      const verdict = chooseSenderBinding(
        'news@substack.com',
        [
          candidate({ id: 'one', source: { domain: 'alpha.substack.com', platform: 'substack' } }),
          candidate({ id: 'two', source: { domain: 'alpha.substack.com', platform: 'substack' } }),
        ],
        'Alpha <alpha.substack.com>',
      );
      expect(verdict).toEqual({ bound: false, reason: 'platform_needs_list_id' });
    });

    it('falls back to ambiguous when List-ID names none of them', () => {
      expect(
        chooseSenderBinding('alpha@substack.com', twoSubstacks(), 'Gamma <gamma.substack.com>'),
      ).toEqual({ bound: false, reason: 'platform_needs_list_id' });
    });

    /**
     * This used to assert the opposite — that a lone Substack subscription
     * binds with no `List-ID` at all — and that was F-16.
     *
     * Having exactly one candidate does not identify the publication; it just
     * removes the choice. Every Substack mails from `substack.com`, so an
     * attacker who publishes on the same platform and subscribes the reader's
     * ingest address to it sends mail that matches the `From:` gate, passes
     * authentication honestly (Substack really did send it), and — with a
     * single candidate — never trips the ambiguity rule. The reader's unrelated
     * subscription gets the attacker's edition.
     *
     * A reader holding exactly one subscription on a platform is the *new*
     * reader, so this was the exposed case rather than an edge one.
     *
     * Refusing costs nothing real: both captured fixtures carry the header —
     * `substack-newsletter.eml` sends `List-ID: Stratechery
     * <stratechery.substack.com>` and `mailchimp-newsletter.eml` sends
     * `List-ID: Morning Brew Daily <daily.morningbrew.com>` — so genuine
     * platform mail identifies its publication and still binds.
     */
    /**
     * `ambiguous` lost every one of its assertions when the platform cases moved
     * to `platform_needs_list_id`, but it is still reachable — two rows on the
     * *same* exact host, which is the duplicate-subscription shape #479 was
     * written for (a tapped row and one ingestion minted). Covered here so the
     * reason does not become unreachable-in-practice and silently rot.
     */
    it('still refuses as ambiguous when two rows share one exact host', () => {
      expect(
        chooseSenderBinding('crew@morningbrew.com', [
          candidate({ id: 'tapped', source: { domain: 'morningbrew.com', platform: null } }),
          candidate({ id: 'minted', source: { domain: 'morningbrew.com', platform: null } }),
        ]),
      ).toEqual({ bound: false, reason: 'ambiguous' });
    });

    it('refuses a lone platform subscription when nothing names the publication', () => {
      expect(
        chooseSenderBinding('alpha@substack.com', [
          candidate({
            id: 'alpha',
            source: { domain: 'alpha.substack.com', platform: 'substack' },
          }),
        ]),
      ).toEqual({ bound: false, reason: 'platform_needs_list_id' });
    });

    it('binds that same lone subscription once List-ID names it', () => {
      const verdict = chooseSenderBinding(
        'alpha@substack.com',
        [
          candidate({
            id: 'alpha',
            source: { domain: 'alpha.substack.com', platform: 'substack' },
          }),
        ],
        'Alpha <alpha.substack.com>',
      );
      expect(verdict.bound).toBe(true);
      if (!verdict.bound) return;
      expect(verdict.evidence.matchKind).toBe('list-id');
    });
  });

  // ── F-18: List-ID narrows a choice, it never contradicts From: ──────────
  describe('a List-ID that contradicts the From: address (F-18)', () => {
    const twoSubstacks = () => [
      candidate({ id: 'alpha', source: { domain: 'alpha.substack.com', platform: 'substack' } }),
      candidate({ id: 'beta', source: { domain: 'beta.substack.com', platform: 'substack' } }),
    ];

    it('refuses a platform mail whose local part names one publication and List-ID the other', () => {
      expect(
        chooseSenderBinding('alpha@substack.com', twoSubstacks(), 'Beta <beta.substack.com>'),
      ).toEqual({ bound: false, reason: 'list_id_conflict' });
    });

    it('ignores a List-ID for a publication the sending domain does not match', () => {
      const verdict = chooseSenderBinding(
        'crew@morningbrew.com',
        [
          candidate({ id: 'brew', source: { domain: 'morningbrew.com', platform: null } }),
          candidate({ id: 'other', source: { domain: 'otherpub.example', platform: null } }),
        ],
        'Other <otherpub.example>',
      );
      expect(verdict.bound).toBe(true);
      if (!verdict.bound) return;
      expect(verdict.subscription.id).toBe('brew');
      expect(verdict.evidence.matchKind).toBe('host');
    });

    it('refuses an exact From: host overridden by a List-ID above the sending host', () => {
      // Both rows pass the From: gate (one exact, one a parent domain), so a
      // forged List-ID could otherwise move the edition off the exact match.
      expect(
        chooseSenderBinding(
          'news@mail.example.com',
          [
            candidate({ id: 'exact', source: { domain: 'mail.example.com', platform: null } }),
            candidate({ id: 'parent', source: { domain: 'example.com', platform: null } }),
          ],
          'Parent <example.com>',
        ),
      ).toEqual({ bound: false, reason: 'list_id_conflict' });
    });

    it('still lets a list under the sending host win (the #484 case)', () => {
      const verdict = chooseSenderBinding(
        'hello@pragmaticengineer.com',
        [
          candidate({ id: 'apex', source: { domain: 'pragmaticengineer.com', platform: null } }),
          candidate({
            id: 'newsletter',
            source: { domain: 'newsletter.pragmaticengineer.com', platform: null },
          }),
        ],
        'The Pragmatic Engineer <newsletter.pragmaticengineer.com>',
      );
      expect(verdict.bound).toBe(true);
      if (!verdict.bound) return;
      expect(verdict.subscription.id).toBe('newsletter');
    });

    it('still binds when the local part and List-ID agree', () => {
      const verdict = chooseSenderBinding(
        'beta@substack.com',
        twoSubstacks(),
        'Beta <beta.substack.com>',
      );
      expect(verdict.bound).toBe(true);
      if (!verdict.bound) return;
      expect(verdict.subscription.id).toBe('beta');
    });

    it('still binds a platform mail whose local part names no held publication', () => {
      // Substack also mails from e.g. `no-reply@substack.com`; that local part
      // names nothing, so List-ID is the only identity and is not contradicted.
      const verdict = chooseSenderBinding(
        'no-reply@substack.com',
        twoSubstacks(),
        'Beta <beta.substack.com>',
      );
      expect(verdict.bound).toBe(true);
      if (!verdict.bound) return;
      expect(verdict.subscription.id).toBe('beta');
    });
  });

  it('refuses when the reader holds no subscriptions at all', () => {
    expect(chooseSenderBinding('crew@morningbrew.com', [])).toEqual({
      bound: false,
      reason: 'no_domain_match',
    });
  });

  it('ignores a candidate whose publication domain is blank', () => {
    const verdict = chooseSenderBinding('crew@morningbrew.com', [
      candidate({ source: { domain: '  ', platform: null }, sender: { domain: null } }),
    ]);
    expect(verdict).toEqual({ bound: false, reason: 'no_domain_match' });
  });

  it('is case- and trailing-dot-insensitive on both sides', () => {
    const verdict = chooseSenderBinding('Crew@MorningBrew.COM.', [
      candidate({ source: { domain: 'MorningBrew.com', platform: null } }),
    ]);
    expect(verdict.bound).toBe(true);
  });
});

describe('bindingReason', () => {
  it('names the evidence that justified the bind', () => {
    const verdict = chooseSenderBinding('crew@morningbrew.com', [candidate()]);
    expect(verdict.bound).toBe(true);
    if (!verdict.bound) return;
    const reason = bindingReason(verdict.evidence);
    expect(reason).toBe(
      'sender-binding host=morningbrew.com matched=morningbrew.com kind=host ' +
        'state=VERIFYING candidates=1',
    );
  });

  // The format is a contract, not prose: `parseBoundHost` reads it back to
  // decide whether a later delivery may bind. Round-trip it.
  it('round-trips through parseBoundHost', () => {
    const verdict = chooseSenderBinding('crew@email.morningbrew.com', [candidate()]);
    expect(verdict.bound).toBe(true);
    if (!verdict.bound) return;
    expect(parseBoundHost(bindingReason(verdict.evidence))).toBe('email.morningbrew.com');
  });
});

describe('parseBoundHost', () => {
  it.each([
    ['a ladder event', 'climbing the ladder at morningbrew.com'],
    ['a migration backfill', 'backfilled from provision_state=ACTIVE at migration 20260902040000'],
    ['a confirmation event', 'confirmation link followed; waiting on a real edition'],
    ['empty', ''],
    ['null', null],
  ])('returns null for %s', (_label, reason) => {
    expect(parseBoundHost(reason as string | null)).toBeNull();
  });

  it('reads the host field exactly, not as a substring of the line', () => {
    const stored = bindingReason({
      senderHost: 'morningbrew.com',
      senderRegistrable: 'morningbrew.com',
      matchedDomain: 'morningbrew.com',
      matchKind: 'host',
      subscribeState: 'VERIFYING',
      candidatesConsidered: 1,
    });
    // The naive `reason.includes(host)` check would answer true for both of
    // these, which is the whole reason the format has a delimiter.
    expect(parseBoundHost(stored)).toBe('morningbrew.com');
    expect(parseBoundHost(stored)).not.toBe('notmorningbrew.com');
    expect(stored.includes('morningbrew.com')).toBe(true);
  });
});

describe('listIdHost', () => {
  it.each([
    ['Stratechery <stratechery.substack.com>', 'stratechery.substack.com'],
    ['Morning Brew Daily <daily.morningbrew.com>', 'daily.morningbrew.com'],
    ['<bare.example.com>', 'bare.example.com'],
    ['no.brackets.example.com', 'no.brackets.example.com'],
    ['  Padded <UPPER.Example.COM.>  ', 'upper.example.com'],
  ])('reads %s', (raw, expected) => {
    expect(listIdHost(raw)).toBe(expected);
  });

  it.each([[null], [undefined], [''], ['<>'], ['nodot'], ['<nodot>']])(
    'returns null for %s',
    (raw) => {
      expect(listIdHost(raw as string | null)).toBeNull();
    },
  );
});
