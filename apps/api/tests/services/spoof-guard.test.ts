import { describe, expect, it } from 'vitest';
import {
  authFromProviderVerdicts,
  parseAuthenticationResults,
  registrableDomain,
  UNKNOWN_AUTH,
  verdictFor,
} from '../../src/services/email/spoof-guard.js';

describe('parseAuthenticationResults', () => {
  it('pulls spf, dkim, dmarc and the signing domain out of a real header', () => {
    const auth = parseAuthenticationResults(
      'mx.google.com; dkim=pass header.d=stratechery.com header.b=abc; ' +
        'spf=pass (google.com: domain of bounce@stratechery.com designates 1.2.3.4) ' +
        'smtp.mailfrom=bounce@stratechery.com; dmarc=pass (p=REJECT sp=REJECT dis=NONE)',
    );
    expect(auth).toMatchObject({
      spf: 'pass',
      dkim: 'pass',
      dmarc: 'pass',
      dkimDomain: 'stratechery.com',
    });
  });

  it('maps the softer SPF results without calling them a failure', () => {
    expect(parseAuthenticationResults('mx; spf=softfail').spf).toBe('softfail');
    expect(parseAuthenticationResults('mx; spf=neutral').spf).toBe('neutral');
    expect(parseAuthenticationResults('mx; spf=none').spf).toBe('none');
    // A temporary DNS error is not evidence of forgery.
    expect(parseAuthenticationResults('mx; spf=temperror').spf).toBe('neutral');
    // A permanent one means the record itself is broken — treat as failure.
    expect(parseAuthenticationResults('mx; spf=permerror').spf).toBe('fail');
  });

  it('returns unknown for a missing or unparseable header', () => {
    expect(parseAuthenticationResults(null)).toEqual(UNKNOWN_AUTH);
    expect(parseAuthenticationResults('')).toEqual(UNKNOWN_AUTH);
    expect(parseAuthenticationResults('nonsense').spf).toBe('unknown');
  });
});

describe('registrableDomain', () => {
  it('reduces an address or host to its last two labels', () => {
    expect(registrableDomain('news@mail.stratechery.com')).toBe('stratechery.com');
    expect(registrableDomain('stratechery.com')).toBe('stratechery.com');
    expect(registrableDomain('a@b.co.uk')).toBe('co.uk');
  });
});

describe('verdictFor', () => {
  const auth = (over: Partial<ReturnType<typeof parseAuthenticationResults>> = {}) => ({
    ...UNKNOWN_AUTH,
    ...over,
  });

  it('fails when DMARC fails — the domain owner’s own policy says it isn’t them', () => {
    expect(verdictFor(auth({ dmarc: 'fail' }), 'x@stratechery.com')).toBe('fail');
    // Even with an otherwise-passing SPF.
    expect(verdictFor(auth({ dmarc: 'fail', spf: 'pass' }), 'x@stratechery.com')).toBe('fail');
  });

  it('fails when both SPF and DKIM fail', () => {
    expect(verdictFor(auth({ spf: 'fail', dkim: 'fail' }), 'x@stratechery.com')).toBe('fail');
  });

  it('passes on DMARC pass', () => {
    expect(verdictFor(auth({ dmarc: 'pass' }), 'x@stratechery.com')).toBe('pass');
  });

  it('passes on an aligned DKIM signature, including a sending subdomain', () => {
    expect(
      verdictFor(auth({ dkim: 'pass', dkimDomain: 'stratechery.com' }), 'x@stratechery.com'),
    ).toBe('pass');
    expect(
      verdictFor(auth({ dkim: 'pass', dkimDomain: 'stratechery.com' }), 'x@mail.stratechery.com'),
    ).toBe('pass');
  });

  it('does NOT pass a valid DKIM signature from an unrelated domain', () => {
    // A signature only proves *someone* signed it — alignment is what ties it
    // to the sender. This is the whole attack it defends against.
    expect(
      verdictFor(auth({ dkim: 'pass', dkimDomain: 'attacker.example' }), 'x@stratechery.com'),
    ).toBe('suspect');
  });

  it('is suspect when there is simply no information', () => {
    expect(verdictFor(UNKNOWN_AUTH, 'x@stratechery.com')).toBe('suspect');
    // A single soft failure isn't enough to reject — quirky forwarders do this.
    expect(verdictFor(auth({ spf: 'softfail' }), 'x@stratechery.com')).toBe('suspect');
    expect(verdictFor(auth({ spf: 'fail' }), 'x@stratechery.com')).toBe('suspect');
  });
});

describe('authFromProviderVerdicts', () => {
  it('maps SES-style verdicts', () => {
    expect(authFromProviderVerdicts({ spf: 'pass', dkim: 'pass', dmarc: 'pass' })).toMatchObject({
      spf: 'pass',
      dkim: 'pass',
      dmarc: 'pass',
    });
  });

  it('treats an unrecognised verdict (SES GRAY / PROCESSING_FAILED) as unknown', () => {
    expect(authFromProviderVerdicts({ spf: 'gray' }).spf).toBe('unknown');
  });
});
