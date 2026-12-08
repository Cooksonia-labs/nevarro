import { describe, expect, it } from 'vitest';
import {
  passwordResetEmailSubject,
  renderPasswordResetEmail,
  renderPasswordResetEmailText,
} from '@nevarro/email';

/**
 * The password reset email is, for most users, the only message Nevarro ever
 * sends them — and the only route back into a locked-out account. These tests
 * guard the delivery-critical properties rather than the wording: a client
 * that renders it wrong, or a spam filter that bins it, is indistinguishable
 * from the reset being broken.
 *
 * Rendering is asserted here; token generation, expiry and single-use are the
 * reset *service's* concern and are covered in `auth.test.ts`.
 */

const RESET_URL = 'https://nevarroapp.com/reset-password?token=abc123_-XYZ';
const PROPS = { resetUrl: RESET_URL, expiresInMinutes: 60 };

describe('password reset email — HTML', () => {
  const html = renderPasswordResetEmail(PROPS);

  it('carries the reset URL on the CTA, which is now the only way in', () => {
    // The paste-in fallback panel was removed, so the button is the single point
    // of failure for the whole reset flow: a broken href here is a locked-out
    // user with nothing to copy instead. Assert the CTA *specifically* rather
    // than "the URL appears somewhere" — a bare count would still pass if the
    // button vanished and only the footer's links remained.
    const cta = html.match(/<a href="([^"]+)"[^>]*>Reset password<\/a>/);
    expect(cta?.[1]).toBe(RESET_URL);

    // Exactly once, and only as an href. Two copies would mean the fallback came
    // back; an occurrence outside an href would mean it is visible as text again.
    const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    expect(hrefs.filter((h) => h === RESET_URL)).toHaveLength(1);
    expect(html).not.toContain(`>${RESET_URL}<`);
  });

  it('lays out with tables, not divs — Outlook ignores max-width on a div', () => {
    expect(html).toContain('<table role="presentation"');
    // The only div permitted is the hidden preheader.
    const divs = [...html.matchAll(/<div\b/g)];
    expect(divs).toHaveLength(1);
  });

  it('states background colours explicitly so dark-mode inversion cannot break it', () => {
    expect(html).toContain('<meta name="color-scheme" content="light only">');
    expect(html).toContain('<meta name="supported-color-schemes" content="light only">');
    // Every painted surface names its own colour rather than inheriting.
    expect(html).toContain('bgcolor="#F1F5F9"'); // page
    expect(html).toContain('bgcolor="#FFFFFF"'); // card
    expect(html).toContain('bgcolor="#0052D9"'); // CTA
  });

  it('has preheader text so the inbox preview is not the wordmark', () => {
    expect(html).toContain('Choose a new password');
    // Hidden, not merely small — it must not render in the body.
    expect(html).toMatch(/<div style="display:none;[^"]*mso-hide:all;/);
  });

  it('is readable with images disabled and loads no web fonts', () => {
    expect(html).not.toContain('<img');
    expect(html).not.toContain('@font-face');
    expect(html).not.toContain('fonts.googleapis');
    expect(html).not.toContain('background-image');
  });

  it('uses only absolute URLs — an email client has no document base', () => {
    const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs) {
      expect(href).toMatch(/^https:\/\//);
    }
  });

  it('styles inline only — Gmail strips <style> blocks', () => {
    expect(html).not.toContain('<style');
  });

  it('escapes a hostile reset URL rather than letting it break out of the href', () => {
    const nasty = renderPasswordResetEmail({
      resetUrl: 'https://nevarroapp.com/reset-password?token="><script>alert(1)</script>',
      expiresInMinutes: 60,
    });
    expect(nasty).not.toContain('<script>');
  });

  it('pluralises the expiry window', () => {
    expect(renderPasswordResetEmail({ ...PROPS, expiresInMinutes: 1 })).toContain('1 minute and');
    expect(html).toContain('60 minutes and');
  });

  it('wears the brand masthead, so it does not arrive looking like it came from nobody', () => {
    // This shipped with a quiet 15px accent-on-white wordmark floating above the
    // copy while the digests carried an accent band. The reset email is the
    // first and often only message Nevarro sends someone, and it looked the
    // least like Nevarro.
    expect(html).toMatch(
      /<table[^>]*bgcolor="#0052D9"[^>]*style="[^"]*border-radius:11px 11px 0 0/,
    );
    expect(html).toContain('neva<span style="color:#BFD9FF;">rr</span>o');

    // Full-bleed, which is why the card's 32px padding had to move to an inner
    // body cell. Left on the card, the band renders as a blue rectangle with a
    // white margin around it — the failure mode that reads as a bug rather than
    // a design choice.
    expect(html).toContain('border-radius:12px;padding:0;');
    expect(html).toContain('<td style="padding:32px;">');

    // Above the copy, not somewhere below it.
    expect(html.indexOf('#BFD9FF')).toBeLessThan(html.indexOf('Reset your password</h1>'));
  });

  it('rules off the fine print, so the reassurance is not mistaken for the action', () => {
    // `bgcolor` on a painted 1px cell rather than an `<hr>`: Word renders an
    // `<hr>` as a fixed etched 3D rule that ignores `border-color`, so the
    // divider would be grey in Outlook and slate everywhere else. The card and
    // panel borders are the same hex but set via `border:`, so this matches the
    // rule and only the rule.
    const rule = html.indexOf('bgcolor="#E2E8F0"');
    expect(rule).toBeGreaterThan(-1);
    expect(rule).toBeGreaterThan(html.indexOf('Reset password</a>'));
    expect(rule).toBeLessThan(html.indexOf("Didn't ask for this"));
  });
});

describe('password reset email — plain-text alternative', () => {
  const text = renderPasswordResetEmailText(PROPS);

  it('is non-empty and contains no markup', () => {
    expect(text.trim().length).toBeGreaterThan(0);
    expect(text).not.toMatch(/<[a-z!/]/i);
    expect(text).not.toContain('&nbsp;');
  });

  it('carries the reset URL bare on its own line so autolinkers find it whole', () => {
    expect(text.split('\n')).toContain(RESET_URL);
  });

  it('states the expiry and the single-use rule, like the HTML does', () => {
    expect(text).toContain('60 minutes');
    expect(text).toContain('once');
  });
});

describe('password reset email — subject', () => {
  it('names the product so it is findable in a search', () => {
    expect(passwordResetEmailSubject()).toBe('Reset your Nevarro password');
  });
});
