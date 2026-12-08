import { describe, expect, it } from 'vitest';
import { formatIngestAlias, sanitizeTag } from '../../src/services/subscriptions/ingest-alias.js';

describe('sanitizeTag', () => {
  it('reduces a domain to a readable, address-safe tag', () => {
    expect(sanitizeTag('stratechery.com')).toBe('stratechery');
    expect(sanitizeTag('www.aviationweek.com')).toBe('aviationweek');
    expect(sanitizeTag('The Diff!')).toBe('thediff');
  });

  it('drops only the final TLD, keeping a meaningful subdomain', () => {
    expect(sanitizeTag('news.mit.edu')).toBe('newsmit');
  });

  it('caps the length so the local part stays well inside RFC 5321', () => {
    expect(sanitizeTag('a'.repeat(80)).length).toBe(24);
  });
});

describe('formatIngestAlias', () => {
  const base = 'u-Ab3dEf9x@in.nevarroapp.com';

  it('plus-addresses the existing hidden address', () => {
    expect(formatIngestAlias(base, 'stratechery')).toBe('u-Ab3dEf9x+stratechery@in.nevarroapp.com');
  });

  it('never compounds a tag onto an existing alias', () => {
    const once = formatIngestAlias(base, 'stratechery')!;
    expect(formatIngestAlias(once, 'thediff')).toBe('u-Ab3dEf9x+thediff@in.nevarroapp.com');
  });

  it('returns null rather than an invalid address', () => {
    expect(formatIngestAlias('not-an-address', 'x')).toBeNull();
    // A tag that sanitizes to nothing has no attribution value.
    expect(formatIngestAlias(base, '...')).toBeNull();
  });

  it('keeps the local part within the 64-character limit', () => {
    const alias = formatIngestAlias(base, sanitizeTag('a'.repeat(80)));
    expect(alias).not.toBeNull();
    const localPart = alias!.slice(0, alias!.lastIndexOf('@'));
    expect(localPart.length).toBeLessThanOrEqual(64);
  });
});
