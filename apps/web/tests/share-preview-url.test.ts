import { describe, expect, it } from 'vitest';
import { buildSharePreviewUrl } from '../src/lib/share-preview-url';

describe('buildSharePreviewUrl', () => {
  it('points at the API preview endpoint, not the SPA /s/:token URL', () => {
    expect(buildSharePreviewUrl('https://api.nevarroapp.com', 'tok123')).toBe(
      'https://api.nevarroapp.com/shares/tok123/preview',
    );
  });

  it('trims a trailing slash on the API base', () => {
    expect(buildSharePreviewUrl('http://localhost:3000/', 'abc')).toBe(
      'http://localhost:3000/shares/abc/preview',
    );
  });

  it('url-encodes tokens so a hostile token cannot break out of the path', () => {
    expect(buildSharePreviewUrl('https://api.nevarroapp.com', 'a/b?c')).toBe(
      'https://api.nevarroapp.com/shares/a%2Fb%3Fc/preview',
    );
  });
});
