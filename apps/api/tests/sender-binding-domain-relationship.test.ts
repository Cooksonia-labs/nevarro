import { describe, expect, it } from 'vitest';
import {
  chooseSenderBinding,
  type BindingCandidate,
} from '../src/services/email/sender-binding.js';
import { verdictFor, parseAuthenticationResults } from '../src/services/email/spoof-guard.js';

/**
 * The domain comparison, and the two directions it has to tell apart.
 *
 * `registrableDomain` is "last two labels" — written for the DMARC alignment
 * check, where folding is conservative because it can only ever turn a `pass`
 * into a `suspect`. Binding reused it to decide whether a sending domain
 * **matches** a subscription, which is the opposite direction: there, folding
 * grants. F-16/F-17.
 *
 * Two relationships have to be distinguished, and the fold cannot see the
 * difference between them:
 *
 *   sender is MORE specific   `mail.morningbrew.com` -> `morningbrew.com`
 *       the publisher's own sending subdomain. Genuine; must still bind.
 *
 *   sender is LESS specific   `substack.com` -> `stratechery.substack.com`
 *       the sender is a shared platform apex. The `From:` domain identifies
 *       the platform, not the publication, so it names nothing on its own —
 *       `List-ID` has to say which publication, or there is no answer.
 *
 *   unrelated                 `evil.co.uk` vs `thetimes.co.uk`
 *       the fold makes these equal. They are not.
 */

function sub(over: Partial<BindingCandidate> & { domain: string }): BindingCandidate {
  return {
    id: over.id ?? `sub-${over.domain}`,
    userId: 'user-A',
    senderId: `sender-${over.domain}`,
    sourceId: `src-${over.domain}`,
    subscribeState: over.subscribeState ?? 'REQUESTED',
    status: 'ACTIVE',
    provisionState: 'PROVISIONED',
    ingestAddress: `u-aaaa+${over.domain}@in.nevarroapp.com`,
    priorBoundHosts: [],
    source: { domain: over.domain, platform: null },
    sender: { domain: over.domain },
  } as BindingCandidate;
}

const outcome = (v: ReturnType<typeof chooseSenderBinding>) =>
  v.bound ? `BOUND(${v.subscription.id},${v.evidence.matchKind})` : `refused:${v.reason}`;

describe('binding — unrelated domains under a shared suffix', () => {
  // Both are real catalog entries; the fold reduces each to its public suffix.
  it.each([
    ['thedailyaus.com.au', 'attacker-registered.com.au'],
    ['dailymaverick.co.za', 'attacker-registered.co.za'],
    ['thetimes.co.uk', 'evil.co.uk'],
  ])('refuses %s mail from %s', (publication, attacker) => {
    expect(outcome(chooseSenderBinding(`news@${attacker}`, [sub({ domain: publication })]))).toBe(
      'refused:no_domain_match',
    );
  });
});

describe('binding — a shared platform names the platform, not the publication', () => {
  const strat = sub({ id: 'sub-strat', domain: 'stratechery.substack.com' });

  it("refuses an attacker's own Substack when the reader holds one unrelated Substack", () => {
    // The attacker publishes on the same platform and subscribes the victim's
    // ingest address to it. Substack itself sends, so the mail authenticates
    // honestly and `suspect` never fires. Without a `List-ID` naming a
    // publication the reader holds, nothing here identifies one.
    expect(outcome(chooseSenderBinding('evilpub@substack.com', [strat]))).toBe(
      'refused:platform_needs_list_id',
    );
  });

  it('refuses even when the attacker supplies a List-ID for their own publication', () => {
    expect(
      outcome(chooseSenderBinding('evilpub@substack.com', [strat], 'Evil <evilpub.substack.com>')),
    ).toBe('refused:platform_needs_list_id');
  });

  it('still binds a genuine platform delivery that names the publication', () => {
    expect(
      outcome(
        chooseSenderBinding('stratechery@substack.com', [strat], 'S <stratechery.substack.com>'),
      ),
    ).toBe('BOUND(sub-strat,list-id)');
  });
});

describe('binding — the relationships that must keep working', () => {
  it('binds the publisher own-domain case', () => {
    expect(
      outcome(chooseSenderBinding('crew@morningbrew.com', [sub({ domain: 'morningbrew.com' })])),
    ).toBe('BOUND(sub-morningbrew.com,host)');
  });

  it("binds a publisher's own sending subdomain", () => {
    // `mail.` is more specific than the publication, so it is genuinely theirs.
    expect(
      outcome(
        chooseSenderBinding('crew@mail.morningbrew.com', [sub({ domain: 'morningbrew.com' })]),
      ),
    ).toBe('BOUND(sub-morningbrew.com,registrable)');
  });

  it('still refuses the lookalikes it always refused', () => {
    const mb = [sub({ domain: 'morningbrew.com' })];
    for (const from of [
      'x@morningbrew.com.attacker.co',
      'x@notmorningbrew.com',
      'x@xn--mrningbrew-o1a.com',
    ]) {
      expect(outcome(chooseSenderBinding(from, mb))).toBe('refused:no_domain_match');
    }
  });
});

describe('DMARC alignment — the fold must not upgrade a spoof', () => {
  const header = (d: string) => `mx.nevarro.com; dkim=pass header.d=${d}; spf=none; dmarc=none`;

  it('accepts a signature from the sending domain itself', () => {
    expect(
      verdictFor(parseAuthenticationResults(header('morningbrew.com')), 'crew@morningbrew.com'),
    ).toBe('pass');
  });

  it('accepts a signature from a subdomain of the sending domain', () => {
    // Real ESPs sign as `mail.publisher.com` for `From: publisher.com`.
    expect(
      verdictFor(
        parseAuthenticationResults(header('mail.morningbrew.com')),
        'crew@morningbrew.com',
      ),
    ).toBe('pass');
  });

  it.each([
    ['evil.com', 'crew@morningbrew.com'],
    ['evil.co.uk', 'crew@thetimes.co.uk'],
    ['evil.com.au', 'crew@crikey.com.au'],
    ['evil.github.io', 'x@someone.github.io'],
  ])('treats d=%s signing for %s as unaligned', (dkimDomain, from) => {
    // The comment on `registrableDomain` claims folding "only ever downgrades a
    // pass to a suspect, never the reverse". For a multi-label public suffix it
    // does exactly the reverse: an attacker's own key, aligned by the fold.
    expect(verdictFor(parseAuthenticationResults(header(dkimDomain)), from)).toBe('suspect');
  });
});
