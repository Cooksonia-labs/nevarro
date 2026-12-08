import { describe, expect, it } from 'vitest';
import { buildShareOgSvg, buildSharePreviewHtml } from '../../src/services/share-og.js';

const META = {
  subject: 'Why the cost-per-read graph beats your stripe statement',
  senderName: 'Stratechery',
  senderDomain: 'stratechery.com',
  receivedAt: '2026-05-30T12:00:00Z',
};

describe('buildShareOgSvg', () => {
  it('embeds the subject + sender + domain inside the SVG body', () => {
    const svg = buildShareOgSvg(META);
    expect(svg).toContain('<svg');
    expect(svg).toContain('width="1200"');
    expect(svg).toContain('height="630"');
    expect(svg).toContain('NEVARRO · SHARED ISSUE');
    expect(svg).toContain('Stratechery');
    expect(svg).toContain('stratechery.com');
    // Subject splits into multiple <text> lines via the soft wrap.
    expect(svg.split('<text').length - 1).toBeGreaterThanOrEqual(4);
  });

  it('xml-escapes user-controlled fields so embedded markup never leaks', () => {
    const svg = buildShareOgSvg({
      ...META,
      subject: 'Hostile <script>alert(1)</script> & "quotes"',
      senderName: "O'Reilly Media",
    });
    expect(svg).not.toContain('<script>');
    expect(svg).toContain('&lt;script&gt;');
    expect(svg).toContain('&amp;');
    expect(svg).toContain('&quot;');
    expect(svg).toContain('O&apos;Reilly Media');
  });

  it('caps the title at three wrapped lines with an ellipsis on overflow', () => {
    const longSubject =
      'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua ut enim ad minim veniam';
    const svg = buildShareOgSvg({ ...META, subject: longSubject });
    expect(svg).toContain('…');
    // Only the title lines + label + sender line + footer = 5 text nodes;
    // never more than 3 title lines no matter how long the subject is.
    const titleNodes = (svg.match(/font-family="ui-serif/g) ?? []).length;
    expect(titleNodes).toBeLessThanOrEqual(3);
  });
});

describe('buildSharePreviewHtml', () => {
  const args = {
    meta: META,
    token: 'abc-123',
    publicBaseUrl: 'https://nevarroapp.com/',
    apiBaseUrl: 'https://api.nevarroapp.com',
  };

  it('emits the required OG + Twitter card meta tags', () => {
    const html = buildSharePreviewHtml(args);
    expect(html).toContain('<meta property="og:title" content="Why the cost-per-read');
    expect(html).toContain('<meta property="og:type" content="article"');
    expect(html).toContain(
      '<meta property="og:image" content="https://api.nevarroapp.com/shares/abc-123/og.svg"',
    );
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image"');
    expect(html).toContain('<meta property="og:url" content="https://nevarroapp.com/s/abc-123"');
  });

  it('includes a meta-refresh + canonical link to the SPA share view', () => {
    const html = buildSharePreviewHtml(args);
    expect(html).toContain(
      '<meta http-equiv="refresh" content="0; url=https://nevarroapp.com/s/abc-123"',
    );
    expect(html).toContain('<link rel="canonical" href="https://nevarroapp.com/s/abc-123"');
  });

  it('xml-escapes hostile subjects inside the meta tag values', () => {
    const html = buildSharePreviewHtml({
      ...args,
      meta: { ...META, subject: 'Quoted "evil" <tag>' },
    });
    expect(html).not.toContain('<tag>');
    expect(html).toContain('&quot;evil&quot;');
    expect(html).toContain('&lt;tag&gt;');
  });

  it('percent-encodes the token in the canonical URL', () => {
    const html = buildSharePreviewHtml({ ...args, token: 'a b/c' });
    expect(html).toContain('https://nevarroapp.com/s/a%20b%2Fc');
  });
});
