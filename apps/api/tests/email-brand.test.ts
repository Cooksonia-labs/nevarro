import { describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import {
  renderDigestEmail,
  renderProductFeedbackEmail,
  renderProductFeedbackEmailText,
  renderSavedDigestEmail,
  renderShareIssueEmail,
  renderShareIssueEmailText,
  renderWelcomeEmail,
  renderWelcomeEmailText,
} from '@nevarro/email';

/**
 * Every Nevarro email wears the same brand and survives the same clients.
 *
 * Before the shared kit there were three independent style systems here — the
 * pre-rebrand stone ramp in the string templates, a plain grey in the digests,
 * and a third with no importers at all — and the digest, the email a reader sees
 * most often, carried no mark whatsoever.
 *
 * These assert the properties that break silently in a real inbox, not the copy.
 * `PasswordResetEmail` has its own suite; it is the reference this pattern came
 * from and is deliberately not duplicated here.
 */

const WELCOME = { appUrl: 'https://nevarroapp.com' };
const SHARE = {
  senderName: 'Jane Reader',
  issueSubject: 'Superintelligence is a dragon',
  newsletterName: 'Platformer',
  personalNote: 'Thought of you.',
  shareUrl: 'https://nevarroapp.com/s/tok123',
  expiresAt: '2026-10-01T00:00:00.000Z',
};
const FEEDBACK = {
  category: 'IDEA',
  message: 'A dark mode for the reader would be lovely.',
  submitterEmail: 'reader@example.com',
  submitterId: 'usr_1',
  createdAt: '2026-09-01T12:00:00.000Z',
};
const DIGEST = {
  recipientEmail: 'reader@example.com',
  digestDate: 'Tuesday, September 1, 2026',
  // No `greeting`. The prop is gone: this fixture was the only thing in the
  // repo that ever set it — `buildDigestProps` omitted the key entirely — so
  // the brand suite was auditing a paragraph no reader has ever received. A
  // fixture richer than production is how the empty `snippet` slot survived
  // here for months.
  issues: [
    {
      id: 'i1',
      subject: 'The Hugging Face attack',
      senderName: 'Platformer',
      domain: 'platformer.news',
      snippet: 'A supply-chain story.',
      readTimeSeconds: 540,
      url: 'https://nevarroapp.com/issue/i1',
    },
    // A publication we have no domain for. Not a contrived case: `/logo` 404s
    // for roughly 6% of the catalog and some publications have no icon anywhere,
    // so the monogram-only branch is a normal render, not an error path.
    {
      id: 'i-nodomain',
      subject: 'Node Weekly 583',
      senderName: 'Node Weekly',
      domain: '',
      snippet: null,
      readTimeSeconds: null,
      url: 'https://nevarroapp.com/issue/i-nodomain',
    },
  ],
  unreadCount: 3,
  topFiveOnly: true,
  includeReadingTime: true,
  includeRecommendations: true,
  recommendations: [
    {
      senderId: 's1',
      senderName: 'Stratechery',
      reason: 'Matches your topics',
      url: 'https://nevarroapp.com/home?space=discover',
    },
  ],
  apiOrigin: 'https://api.nevarroapp.com',
  inboxUrl: 'https://nevarroapp.com/home',
  unsubscribeUrl: 'https://nevarroapp.com/unsubscribe?t=abc',
};
const SAVED = {
  recipientEmail: 'reader@example.com',
  windowLabel: 'Aug 25 – Sep 1',
  issues: [
    {
      id: 'i2',
      subject: 'An LLM wiki changed how I work',
      senderName: 'Platformer',
      domain: 'platformer.news',
      snippet: null,
      readTimeSeconds: 720,
      url: 'https://nevarroapp.com/issue/i2',
    },
  ],
  totalReadSeconds: 720,
  apiOrigin: 'https://api.nevarroapp.com',
  libraryUrl: 'https://nevarroapp.com/library',
  unsubscribeUrl: 'https://nevarroapp.com/unsubscribe?t=xyz',
};

/**
 * The string-built transactional mail. Carries no images at all — nothing in it
 * is worth the cost of a blocked fetch.
 */
function transactionalHtml(): Array<[string, string]> {
  return [
    ['welcome', renderWelcomeEmail(WELCOME)],
    ['share', renderShareIssueEmail(SHARE)],
    ['feedback', renderProductFeedbackEmail(FEEDBACK)],
  ];
}

/**
 * The two digests. The only mail that may carry an `<img>`, because a
 * publisher's logo is worth showing and cannot be set in type.
 */
async function digestHtml(): Promise<Array<[string, string]>> {
  const [digest, saved] = await Promise.all([
    renderDigestEmail(DIGEST),
    renderSavedDigestEmail(SAVED),
  ]);
  return [
    ['digest', digest.html],
    ['saved-digest', saved.html],
  ];
}

/** Every email in the product, HTML side. */
async function allHtml(): Promise<Array<[string, string]>> {
  return [...transactionalHtml(), ...(await digestHtml())];
}

describe('every email carries the Nevarro brand', () => {
  // Matched as one unit, not "contains neva" plus "contains the accent
  // somewhere": the accent also paints buttons and links, so a split
  // assertion stays green when the mark itself loses its colour.
  //
  // One form now, and pinned in both directions. The masthead used to be the
  // digests' alone — transactional mail wore a quiet 15px accent-on-white
  // wordmark, which is why the password reset, the only route back into a
  // locked-out account, read as a plain notice from nobody in particular. Both
  // shells paint the band now, so the double-r is brand ice everywhere (accent
  // on accent would be invisible) and the accent-on-white form must not return.
  it('reverses the wordmark out of an accent masthead, in every email', async () => {
    for (const [name, html] of await allHtml()) {
      expect(html, name).toMatch(/neva<span style="color:#BFD9FF;?">rr<\/span>o/i);
      // The band behind it, as an attribute and not only as CSS — Outlook drops
      // the inline background and would leave a white-on-white wordmark. A
      // `<table>`, which the CTA cannot satisfy: `ctaButtonHtml` paints the
      // accent on a `<td>`.
      expect(html, name).toMatch(/<table[^>]*bgcolor="#0052D9"/i);
      // 11px, not the card's 12px: the band sits inside a 1px border, and
      // `overflow:hidden` cannot clip it because Outlook ignores it. A band that
      // loses the top-only radius is a blue rectangle floating in a rounded
      // card — the exact thing this asserts against.
      expect(html, name).toMatch(/border-radius:\s*11px 11px 0 0/);
      // The pairing this replaced. Accent on white is 4.6:1 and perfectly
      // legible, so a template that regressed to it would look fine in
      // isolation and wrong only beside the others — precisely the drift the
      // shared shell exists to stop.
      expect(html, name).not.toMatch(/neva<span style="color:#0052D9;?">rr<\/span>o/i);
    }
  });

  // Every other assertion in this file matches the raw string. That is blind to
  // the one defect that made these emails look broken in an actual client: the
  // string templates concatenate `style="…"` without escaping, so a family name
  // quoted with `"` closed the attribute early and an HTML parser dropped every
  // declaration after `font-family` — size, colour, line-height, weight, margin.
  // Ten elements per transactional email rendered as default-serif black text
  // while `toContain('font-size:20px')` stayed green, because the string really
  // did contain a declaration the renderer never saw.
  //
  // So this one parses. A string assertion cannot be made to catch it.
  it('keeps every style attribute intact once an HTML parser has read it', async () => {
    for (const [name, html] of await allHtml()) {
      const doc = new JSDOM(html).window.document;
      const styled = [...doc.querySelectorAll('[style]')];
      expect(styled.length, name).toBeGreaterThan(0);

      for (const el of styled) {
        const style = el.getAttribute('style') ?? '';
        if (!style.includes('font-family')) continue;
        // The stack ends in `sans-serif`. A truncated attribute stops at
        // `BlinkMacSystemFont,` and never reaches it.
        expect(style, `${name}: <${el.tagName.toLowerCase()}> style truncated`).toContain(
          'sans-serif',
        );
      }

      // The parser invents attribute names out of the spilled remainder, so a
      // regression also shows up as garbage on the element. Nothing legitimate
      // here carries an attribute with a quote or a colon in its name.
      for (const el of styled) {
        for (const attr of el.attributes) {
          expect(attr.name, `${name}: stray attribute from a truncated style`).not.toMatch(/["':]/);
        }
      }
    }
  });

  it('applies the declarations it states, not merely contains them', async () => {
    for (const [name, html] of await allHtml()) {
      const doc = new JSDOM(html).window.document;
      const heading = doc.querySelector('h1');
      if (!heading) continue;
      // Read back off the CSSOM, which is what a client actually resolves.
      expect(
        heading.style.fontSize,
        `${name}: h1 font-size never reached the renderer`,
      ).toBeTruthy();
      expect(heading.style.color, `${name}: h1 colour never reached the renderer`).toBeTruthy();
    }
  });

  it('paints on the Nevarro page background, not the old stone or grey ramps', async () => {
    for (const [name, html] of await allHtml()) {
      expect(html.toUpperCase(), name).toContain('#F1F5F9');
      // The palettes this replaced.
      expect(html.toLowerCase(), name).not.toContain('#fafaf9'); // stone
      expect(html.toLowerCase(), name).not.toContain('#0c0a09'); // stone ink
    }
  });
});

describe('every email survives a real mail client', () => {
  it('declares a light-only colour scheme so inversion cannot half-apply', async () => {
    for (const [name, html] of await allHtml()) {
      // Both metas, matched whole. `supported-color-schemes` contains the
      // substrings "color-scheme" and "light only" all by itself, so loose
      // `toContain` checks stayed green with one of the two deleted.
      expect(html, name).toMatch(/<meta name="color-scheme" content="light only"\s*\/?>/);
      expect(html, name).toMatch(
        /<meta name="supported-color-schemes" content="light only"\s*\/?>/,
      );
    }
  });

  it('loads no web fonts, and no images outside the digests', async () => {
    for (const [name, html] of transactionalHtml()) {
      expect(html, name).not.toContain('<img');
    }
    for (const [name, html] of await allHtml()) {
      expect(html, name).not.toContain('@font-face');
      expect(html, name).not.toContain('fonts.googleapis');
    }
  });

  /**
   * The rule that replaced a blanket "no `<img>`" once the digests earned one.
   *
   * A blocked image is the *common* case, not the edge one, so the interesting
   * property is not whether an image is present but whether the design still
   * works without it. Each of these is a way the picture collapses:
   *
   * - no `alt` → an empty box where the publisher's mark should be;
   * - no `width`/`height` → the row reflows when the image is blocked, which is
   *   what turns a tidy list into a ragged one in exactly the clients that block;
   * - no `bgcolor` on the cell → a white square rather than the initials chip,
   *   and nothing to read the alt text against.
   *
   * Together they are what makes a 404, a 429 and a blocked fetch all render as
   * the same deliberate-looking monogram.
   */
  it('never lets a digest depend on an image loading', async () => {
    for (const [name, html] of await digestHtml()) {
      const positions = [...html.matchAll(/<img[^>]*>/g)];
      expect(positions.length, `${name}: expected at least one logo`).toBeGreaterThan(0);

      for (const match of positions) {
        const img = match[0];
        expect(img, `${name}: alt — ${img}`).toMatch(/alt="[^"]+"/);
        expect(img, `${name}: width — ${img}`).toMatch(/width="40"/);
        expect(img, `${name}: height — ${img}`).toMatch(/height="40"/);

        // The cell it sits in has to paint the fallback itself. Walking back to
        // the opening `<td` is crude but it is the actual containment question —
        // asserting "the document contains a bgcolor somewhere" would pass with
        // the chip's background deleted.
        const cell = html.slice(html.lastIndexOf('<td', match.index!), match.index!);
        expect(cell, `${name}: chip cell — ${cell}`).toMatch(/bgcolor="#[0-9A-Fa-f]{6}"/);
      }
    }
  });

  it('falls back to a monogram, with no image at all, when we have no domain', async () => {
    const [digest] = await digestHtml();
    const html = digest![1];
    // The fixture holds two issues and only one has a domain.
    expect([...html.matchAll(/<img[^>]*>/g)]).toHaveLength(1);
    // "Node Weekly" → NW, rendered as the cell's own text rather than alt text.
    expect(html).toMatch(/>NW<\/td>/);
  });

  it('points logos at our own proxy, not a third-party icon service', async () => {
    for (const [name, html] of await digestHtml()) {
      for (const src of [...html.matchAll(/<img[^>]*src="([^"]+)"/g)].map((m) => m[1]!)) {
        expect(src, `${name}: ${src}`).toContain('https://api.nevarroapp.com/logo?');
        // Which newsletters a reader takes must not leak to Google or DuckDuckGo
        // — the whole reason `/logo` proxies instead of linking straight out.
        expect(src, `${name}: ${src}`).not.toMatch(/google|duckduckgo|clearbit|icon\.horse/i);
      }
    }
  });

  it('uses only absolute URLs — an email client has no document base', async () => {
    for (const [name, html] of await allHtml()) {
      const urls = [
        ...[...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]!),
        // `src` too: a relative logo URL resolves against nothing and 404s in
        // every client, which the `href`-only check could never see.
        ...[...html.matchAll(/src="([^"]+)"/g)].map((m) => m[1]!),
      ];
      for (const url of urls) {
        expect(url.startsWith('https://') || url.startsWith('mailto:'), `${name}: ${url}`).toBe(
          true,
        );
      }
    }
  });
});

describe('every email has a real plain-text alternative', () => {
  it('is non-empty and free of markup', async () => {
    const [digest, saved] = await Promise.all([
      renderDigestEmail(DIGEST),
      renderSavedDigestEmail(SAVED),
    ]);
    const texts: Array<[string, string]> = [
      ['welcome', renderWelcomeEmailText(WELCOME)],
      ['share', renderShareIssueEmailText(SHARE)],
      ['feedback', renderProductFeedbackEmailText(FEEDBACK)],
      ['digest', digest.text],
      ['saved-digest', saved.text],
    ];
    for (const [name, text] of texts) {
      expect(text.trim().length, name).toBeGreaterThan(0);
      expect(text, name).not.toMatch(/<[a-z!/]/i);
      expect(text, name).not.toContain('&nbsp;');
    }
  });

  it('carries the destination URL bare, so autolinkers find it whole', () => {
    expect(renderWelcomeEmailText(WELCOME).split('\n')).toContain(WELCOME.appUrl);
    expect(renderShareIssueEmailText(SHARE).split('\n')).toContain(SHARE.shareUrl);
  });
});

describe('untrusted input stays escaped', () => {
  it('does not let a hostile share note or feedback message inject markup', () => {
    const evil = '"><script>alert(1)</script>';
    expect(renderShareIssueEmail({ ...SHARE, personalNote: evil })).not.toContain('<script>');
    expect(renderProductFeedbackEmail({ ...FEEDBACK, message: evil })).not.toContain('<script>');
  });
});
