import { describe, expect, it } from 'vitest';
import { sanitizeNewsletterHtml } from '../src/lib/reader/sanitize';

/**
 * `sanitizeNewsletterHtml` is the last thing between stored publisher HTML and
 * `dangerouslySetInnerHTML` on two reader surfaces, and it had no tests at all.
 *
 * Every case below asserts **both** directions where that is meaningful: the
 * hostile construct is gone *and* the neighbouring benign markup survived. A
 * suite that only checked for absence would pass against a sanitizer that
 * returned the empty string, which is the failure mode a reader would report as
 * "the edition is blank" rather than as a security bug.
 */

describe('script execution vectors', () => {
  it('strips <script> but keeps the prose around it', () => {
    const out = sanitizeNewsletterHtml('<p>before</p><script>alert(1)</script><p>after</p>');
    expect(out).not.toMatch(/<script/i);
    expect(out).not.toContain('alert(1)');
    expect(out).toContain('before');
    expect(out).toContain('after');
  });

  it('strips inline event handlers but keeps the element', () => {
    const out = sanitizeNewsletterHtml('<p onclick="steal()" onmouseover="x()">text</p>');
    expect(out).not.toMatch(/onclick/i);
    expect(out).not.toMatch(/onmouseover/i);
    expect(out).toContain('text');
    expect(out).toMatch(/<p/i);
  });

  it('strips an onerror on an image while leaving the image', () => {
    const out = sanitizeNewsletterHtml('<img src="https://e.test/a.png" onerror="steal()">');
    expect(out).not.toMatch(/onerror/i);
    expect(out).toContain('https://e.test/a.png');
  });

  it('drops a javascript: href but keeps the link text', () => {
    const out = sanitizeNewsletterHtml('<a href="javascript:alert(1)">click</a>');
    expect(out).not.toMatch(/javascript:/i);
    expect(out).toContain('click');
  });

  it('drops a data: URL from an anchor — the navigable case', () => {
    // `a` is not in DOMPurify's built-in DATA_URI_TAGS, so both of these lose
    // the href. This is the case that matters: a link is something the reader
    // can be induced to activate, and a `data:` document activates in the app's
    // own context.
    for (const href of [
      'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
      'data:image/svg+xml,<svg/>',
    ]) {
      const out = sanitizeNewsletterHtml(`<a href="${href}">click</a>`);
      expect(out, `href ${href} survived on an anchor`).not.toContain('data:');
      expect(out).toContain('click');
    }
  });

  it('leaves a data: URL on an image, where it is inert', () => {
    // Deliberate, and pinned so nobody "fixes" it with a hook.
    //
    // `img` IS in DOMPurify's DATA_URI_TAGS, so these survive — and they are
    // harmless. `data:text/html` in an <img> is not a document; it fails to
    // decode and nothing runs. An SVG loaded through <img src> has scripting
    // disabled by the browser, so the onload below never fires.
    //
    // Removing them would require `DOMPurify.addHook`, which
    // `sanitizer-invariants.test.ts` forbids because hooks are registered on a
    // module-level singleton and make five open advisories reachable. That is a
    // real cost for no benefit.
    const html = sanitizeNewsletterHtml(
      '<img src="data:image/svg+xml,<svg onload=alert(1)/>"><img src="data:text/html;base64,AAA">',
    );
    expect(html).toContain('data:image/svg+xml');

    // What must NOT survive is a scheme that executes on navigation.
    expect(sanitizeNewsletterHtml('<img src="javascript:alert(1)">')).not.toContain('javascript:');
  });

  it('keeps an ordinary https image, so the URL policy is not just "block everything"', () => {
    const out = sanitizeNewsletterHtml(
      '<img src="https://api.test/proxy/image?url=x" alt="chart">',
    );
    expect(out).toContain('https://api.test/proxy/image?url=x');
    expect(out).toContain('chart');
  });

  it('keeps mailto and relative links', () => {
    const out = sanitizeNewsletterHtml(
      '<a href="mailto:a@b.test">mail</a><a href="/local">local</a>',
    );
    expect(out).toContain('mailto:a@b.test');
    expect(out).toContain('/local');
  });
});

describe('embedded and interactive elements', () => {
  it('strips iframes', () => {
    const out = sanitizeNewsletterHtml('<p>a</p><iframe src="https://evil.test"></iframe>');
    expect(out).not.toMatch(/<iframe/i);
    expect(out).not.toContain('evil.test');
    expect(out).toContain('a');
  });

  it('strips form elements, which could phish inside a trusted reader', () => {
    const out = sanitizeNewsletterHtml(
      '<form action="https://evil.test"><input name="password"><button>Go</button></form><p>body</p>',
    );
    expect(out).not.toMatch(/<form/i);
    expect(out).not.toMatch(/<input/i);
    expect(out).not.toMatch(/<button/i);
    expect(out).not.toContain('evil.test');
    expect(out).toContain('body');
  });

  it('strips object and embed', () => {
    const out = sanitizeNewsletterHtml('<object data="x.swf"></object><embed src="y.swf">');
    expect(out).not.toMatch(/<object/i);
    expect(out).not.toMatch(/<embed/i);
  });
});

describe('publisher styling', () => {
  it('strips <style> blocks', () => {
    const out = sanitizeNewsletterHtml('<style>body{display:none}</style><p>visible</p>');
    expect(out).not.toMatch(/<style/i);
    expect(out).not.toContain('display:none');
    expect(out).toContain('visible');
  });

  it('strips the style attribute, which is what keeps dark mode under token control', () => {
    const out = sanitizeNewsletterHtml('<p style="background:#fff;color:#000">hardcoded light</p>');
    expect(out).not.toMatch(/style=/i);
    expect(out).not.toContain('#fff');
    expect(out).toContain('hardcoded light');
  });

  it('strips bgcolor, which is the other way a publisher pins a background', () => {
    const out = sanitizeNewsletterHtml('<td bgcolor="#ffffff">cell</td>');
    expect(out).not.toMatch(/bgcolor/i);
    expect(out).toContain('cell');
  });
});

describe('intrinsic image size', () => {
  it('keeps width and height so the browser can reserve the box', () => {
    // Without these the sanitizer hands the layout engine an image with no
    // ratio, and every one pops the text down as it decodes.
    const out = sanitizeNewsletterHtml('<img src="https://e.test/a.png" width="800" height="450">');
    expect(out).toMatch(/width="800"/);
    expect(out).toMatch(/height="450"/);
  });

  it('keeps the 1x1 attributes the tracking-pixel CSS rule selects on', () => {
    // `prose.css` hides `img[width='1']`. That rule could never match while the
    // attribute was being stripped here.
    const out = sanitizeNewsletterHtml('<img src="https://e.test/px.gif" width="1" height="1">');
    expect(out).toMatch(/width="1"/);
  });
});
