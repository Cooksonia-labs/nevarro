import { describe, expect, it } from 'vitest';
import {
  addressDomain,
  containsInboundAddress,
  extractAddressToken,
  formatInboundAddress,
  generateAddressToken,
  INBOUND_ADDRESS_DOMAINS,
  normalizeInboundAddress,
} from '../src/services/accounts/inbound-address.js';

describe('normalizeInboundAddress', () => {
  it('passes a bare address through, lowercased', () => {
    expect(normalizeInboundAddress('u-Ab3dEf9z@In.Nevarroapp.COM')).toBe(
      'u-ab3def9z@in.nevarroapp.com',
    );
  });

  it('unwraps the display-name form mail headers actually carry', () => {
    expect(normalizeInboundAddress('"Nevarro Reader" <u-Ab3dEf9z@in.nevarroapp.com>')).toBe(
      'u-ab3def9z@in.nevarroapp.com',
    );
  });

  // The whole reason this function exists: citext gives us case-insensitive
  // matching for free, but it cannot strip a tag. A per-source alias has to
  // resolve to the account that owns the bare address.
  it('strips a per-source +tag back to the owning address', () => {
    expect(normalizeInboundAddress('u-ab3def9z+stratechery@in.nevarroapp.com')).toBe(
      'u-ab3def9z@in.nevarroapp.com',
    );
  });

  it('strips everything from the FIRST plus, not the last', () => {
    expect(normalizeInboundAddress('u-ab3def9z+a+b@in.nevarroapp.com')).toBe(
      'u-ab3def9z@in.nevarroapp.com',
    );
  });

  it('does not treat a plus in the domain as a tag', () => {
    expect(normalizeInboundAddress('u-ab3def9z@in.nevarro+app.com')).toBe(
      'u-ab3def9z@in.nevarro+app.com',
    );
  });

  it('tolerates surrounding whitespace', () => {
    expect(normalizeInboundAddress('  u-ab3def9z@in.nevarroapp.com \n')).toBe(
      'u-ab3def9z@in.nevarroapp.com',
    );
  });

  // Legacy addresses predate the Nevarro rename. They must still normalize —
  // the domain is never validated, only carried through.
  it('keeps a legacy domain intact', () => {
    expect(normalizeInboundAddress('u-ab3def9z@in.flimsi.app')).toBe('u-ab3def9z@in.flimsi.app');
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['empty', ''],
    ['whitespace only', '   '],
    ['no at sign', 'u-ab3def9z'],
    ['empty local part', '@in.nevarroapp.com'],
    ['empty domain', 'u-ab3def9z@'],
    ['tag with no base', '+tag@in.nevarroapp.com'],
  ])('returns null for %s', (_label, input) => {
    expect(normalizeInboundAddress(input)).toBeNull();
  });
});

describe('formatInboundAddress', () => {
  it('formats a token against the configured domain', () => {
    expect(formatInboundAddress('Ab3dEf9z', 'in.nevarroapp.com')).toBe(
      'u-Ab3dEf9z@in.nevarroapp.com',
    );
  });

  it('round-trips a freshly minted token through normalization', () => {
    const address = formatInboundAddress(generateAddressToken(), 'in.nevarroapp.com');
    expect(normalizeInboundAddress(address)).toBe(address.toLowerCase());
  });
});

/**
 * The leak scan in `subscription-email-privacy.test.ts` runs on this. It used
 * to compare against the single literal `'@in.nevarroapp.com'`, which would
 * have missed a leaked legacy address entirely — the case below is the one
 * that was silently unprotected.
 */
describe('containsInboundAddress', () => {
  it.each([
    ['the current domain', 'contact us at u-Ab3dEf9z@in.nevarroapp.com today'],
    ['the legacy domain', 'contact us at u-Ab3dEf9z@in.flimsi.app today'],
    ['a plus alias on the legacy domain', 'u-Ab3dEf9z+substack@in.flimsi.app'],
  ])('catches %s', (_label, body) => {
    expect(containsInboundAddress(body)).toBe(true);
  });

  it.each([
    ['an ordinary address', 'someone@example.com'],
    ['a lookalike domain', 'u-Ab3dEf9z@in.nevarroapp.com.evil.test'.replace('@', '@notreally-')],
    ['the marketing domain', 'hello@nevarroapp.com'],
    ['an empty body', ''],
  ])('does not fire on %s', (_label, body) => {
    expect(containsInboundAddress(body)).toBe(false);
  });

  it('names every domain addresses have been minted on', () => {
    // If a third domain is ever minted on, it must land here or the leak scan
    // silently stops covering it.
    expect([...INBOUND_ADDRESS_DOMAINS]).toEqual(['in.nevarroapp.com', 'in.flimsi.app']);
  });
});

/**
 * The safe halves of a recipient — what may appear in a log line or an operator
 * response. Cases mirror `services/email-worker/test/address.spec.ts` so the
 * Worker's transcription and this, the authority, stay pinned to the same
 * behaviour.
 */
describe('extractAddressToken', () => {
  it('pulls the token out of a delivery address', () => {
    expect(extractAddressToken('u-deadbeef@in.nevarroapp.com')).toBe('deadbeef');
  });

  it('ignores a per-source tag', () => {
    expect(extractAddressToken('u-deadbeef+stratechery@in.nevarroapp.com')).toBe('deadbeef');
  });

  // Case-folded, because it comes back through `normalizeInboundAddress`. The
  // minted alphabet is mixed-case, so this is not the stored token byte for
  // byte — it does not need to be. The column is `citext`, so the token is only
  // ever compared case-insensitively, and this value exists to be read in a log
  // line rather than matched on.
  it('unwraps the angle-bracket form and folds case', () => {
    expect(extractAddressToken('Reader <u-a1b2C3_4@in.nevarroapp.com>')).toBe('a1b2c3_4');
  });

  it('returns null for the shared master ingest address', () => {
    // Not an error — under INGEST_MODE=master this is the ordinary case.
    expect(extractAddressToken('newsletters@in.nevarroapp.com')).toBeNull();
  });

  it('returns null for a token of the wrong length', () => {
    expect(extractAddressToken('u-short@in.nevarroapp.com')).toBeNull();
  });

  it('returns null for junk', () => {
    expect(extractAddressToken(null)).toBeNull();
    expect(extractAddressToken('')).toBeNull();
    expect(extractAddressToken('not-an-address')).toBeNull();
  });
});

describe('addressDomain', () => {
  it('returns the domain', () => {
    expect(addressDomain('u-deadbeef+tag@in.nevarroapp.com')).toBe('in.nevarroapp.com');
  });

  it('lowercases what relays rewrote', () => {
    expect(addressDomain('Reader <U-DEADBEEF@IN.NEVARROAPP.COM>')).toBe('in.nevarroapp.com');
  });

  it('returns null for junk', () => {
    expect(addressDomain('nope')).toBeNull();
  });
});
