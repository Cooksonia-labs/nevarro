import { describe, it, expect } from 'vitest';
import { addressDomain, extractAddressToken, normalizeInboundAddress } from '../src/address';

describe('normalizeInboundAddress', () => {
  it('unwraps the angle-bracket form mail headers actually carry', () => {
    expect(normalizeInboundAddress('Stratechery <u-8Kf29xQp@in.nevarroapp.com>')).toBe(
      'u-8kf29xqp@in.nevarroapp.com',
    );
  });

  it('drops a +tag so a per-source alias resolves to the bare mailbox', () => {
    expect(normalizeInboundAddress('u-8Kf29xQp+stratechery@in.nevarroapp.com')).toBe(
      'u-8kf29xqp@in.nevarroapp.com',
    );
  });

  it('drops everything from the FIRST + onward', () => {
    expect(normalizeInboundAddress('u-8Kf29xQp+a+b@in.nevarroapp.com')).toBe(
      'u-8kf29xqp@in.nevarroapp.com',
    );
  });

  it('folds case, because relays rewrite the domain', () => {
    expect(normalizeInboundAddress('U-8Kf29xQp@IN.NevarroApp.COM')).toBe(
      'u-8kf29xqp@in.nevarroapp.com',
    );
  });

  it('keeps a legacy in.flimsi.app address addressable', () => {
    expect(normalizeInboundAddress('u-8Kf29xQp@in.flimsi.app')).toBe('u-8kf29xqp@in.flimsi.app');
  });

  it('returns null for things that are not addresses', () => {
    for (const input of [null, undefined, '', '   ', 'not-an-address', '@x.com', 'a@']) {
      expect(normalizeInboundAddress(input)).toBeNull();
    }
  });
});

describe('extractAddressToken', () => {
  it('reads the token out of a minted address', () => {
    expect(extractAddressToken('u-8Kf29xQp@in.nevarroapp.com')).toBe('8kf29xqp');
  });

  it('reads the token through a display name and a +tag', () => {
    expect(extractAddressToken('Nevarro <u-8Kf29xQp+stratechery@in.nevarroapp.com>')).toBe(
      '8kf29xqp',
    );
  });

  it('accepts a token containing - and _, which are in the alphabet', () => {
    // The separator is the leading `u-` only; the token is not delimited.
    expect(extractAddressToken('u-a-b_c12x@in.nevarroapp.com')).toBe('a-b_c12x');
  });

  it('returns null for the master ingest address, which carries no token', () => {
    // INGEST_MODE=master is the API's shipped default: no token, route by sender.
    expect(extractAddressToken('newsletters@in.nevarroapp.com')).toBeNull();
  });

  it('returns null when the token is not exactly 8 characters', () => {
    expect(extractAddressToken('u-short@in.nevarroapp.com')).toBeNull();
    expect(extractAddressToken('u-waytoolongtoken@in.nevarroapp.com')).toBeNull();
  });

  it('returns null for a local part that merely starts with u', () => {
    expect(extractAddressToken('updates@in.nevarroapp.com')).toBeNull();
  });
});

describe('addressDomain', () => {
  it('returns the domain half', () => {
    expect(addressDomain('newsletter@stratechery.com')).toBe('stratechery.com');
  });

  it('returns null when there is no address', () => {
    expect(addressDomain('nonsense')).toBeNull();
  });
});
