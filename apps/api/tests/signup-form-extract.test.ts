import { describe, expect, it } from 'vitest';
import {
  buildPayload,
  classifyResponse,
  extractForms,
  isChallengePage,
  isHoneypot,
  pickEmailField,
  pickSignupForm,
} from '../src/services/signup/form-extract.js';

/**
 * Every fixture here is markup or a response shape observed on a live site
 * during the ten-publication submission sample. They are transcribed, not
 * invented, because both bugs this file guards against were found by running
 * against real publishers and neither was visible from the response.
 */

const BASE = 'https://devopsweekly.com/';

/** devopsweekly.com's live Mailchimp embed, attribute for attribute. */
const MAILCHIMP = `
<form action="https://devopsweekly.us2.list-manage.com/subscribe/post" method="post">
  <input type="hidden" name="u" value="b6635e37e35fa5eff0c2a947a">
  <input type="hidden" name="id" value="a63f24d068">
  <div style="position: absolute; left: -5000px;" aria-hidden="true">
    <input type="text"  name="b_name"  tabindex="-1" value="" placeholder="Freddie" id="b_name">
    <input type="email" name="b_email" tabindex="-1" value="" placeholder="youremail@gmail.com" id="b_email">
  </div>
  <div class="mergeRow mergeRow-email" id="mergeRow-0">
    <input type="email" name="MERGE0" id="MERGE0" size="25" value="">
  </div>
  <input type="submit" name="subscribe" value="Subscribe">
</form>`;

function form(html: string, base = BASE) {
  const f = pickSignupForm(extractForms(html, base));
  if (!f) throw new Error('no signup form found in fixture');
  return f;
}

describe('form extraction', () => {
  it('chooses the real email field over a decoy that looks better', () => {
    // b_email is type=email, is named ...email, and comes first. MERGE0 is real.
    expect(pickEmailField(form(MAILCHIMP).fields)?.name).toBe('MERGE0');
  });

  it('recognises both Mailchimp decoys and leaves them empty', () => {
    const { fields, honeypots, emailField } = buildPayload(form(MAILCHIMP), 'probe@example.com');
    expect(emailField).toBe('MERGE0');
    expect(fields.MERGE0).toBe('probe@example.com');
    expect(fields.b_email).toBe('');
    expect(fields.b_name).toBe('');
    expect(honeypots.sort()).toEqual(['b_email', 'b_name']);
  });

  it('carries hidden integration fields verbatim', () => {
    // Dropping u/id is the most common reason a hand-rolled Mailchimp post fails.
    const { fields } = buildPayload(form(MAILCHIMP), 'p@e.com');
    expect(fields.u).toBe('b6635e37e35fa5eff0c2a947a');
    expect(fields.id).toBe('a63f24d068');
  });

  it('spots a decoy hidden only by its ancestor container', () => {
    // The jsdom upgrade: the input itself looks ordinary, the wrapper is
    // off-canvas. A flat tag scanner cannot see this.
    const html = `<form action="/s" method="post">
      <div style="position:absolute; left:-9999px"><input type="text" name="website" value=""></div>
      <input type="email" name="email" value="">
    </form>`;
    const f = form(html);
    const website = f.fields.find((x) => x.name === 'website')!;
    expect(isHoneypot(website)).toBe(true);
    expect(pickEmailField(f.fields)?.name).toBe('email');
  });

  it('a decoy holding the best name still loses to the real field', () => {
    const html = `<form action="/s" method="post">
      <input type="email" name="email" tabindex="-1" value="">
      <input type="email" name="subscriber_email" value="">
    </form>`;
    const { fields, honeypots, emailField } = buildPayload(form(html), 'p@e.com');
    expect(emailField).toBe('subscriber_email');
    expect(fields.email).toBe('');
    expect(honeypots).toEqual(['email']);
  });

  it('spots the Gravity Forms new-password decoy', () => {
    const html = `<form action="/" method="post">
      <input name="input_6" id="input_1_6" type="text" value="" autocomplete="new-password"/>
      <input name="input_5" id="input_1_5" type="email" value="" placeholder="Email Address"/>
    </form>`;
    const { emailField, honeypots } = buildPayload(form(html), 'p@e.com');
    expect(emailField).toBe('input_5');
    expect(honeypots).toEqual(['input_6']);
  });

  it('does not flag an ordinary field', () => {
    const html = `<form action="/s" method="post">
      <input type="email" name="email" class="form-input" placeholder="you@example.com" autocomplete="email">
    </form>`;
    const f = form(html);
    expect(isHoneypot(f.fields[0]!)).toBe(false);
  });

  it('omits unchecked boxes, like a browser', () => {
    const html = `<form action="/s" method="post">
      <input type="email" name="email" value="">
      <input type="checkbox" name="optin_a" value="1">
      <input type="checkbox" name="optin_b" value="1" checked>
    </form>`;
    const { fields } = buildPayload(form(html), 'p@e.com');
    expect(fields.optin_a).toBeUndefined();
    expect(fields.optin_b).toBe('1');
  });

  it('resolves a relative action against the page URL', () => {
    const f = form(
      `<form action="/create" method="post"><input type="email" name="email"></form>`,
      'https://garbageday.email/subscribe',
    );
    expect(f.action).toBe('https://garbageday.email/create');
  });

  it('prefers the POST signup form over a GET search box', () => {
    const html = `
      <form action="/search"><input type="text" name="q"></form>
      <form action="/subscribe" method="post"><input type="email" name="email"><input type="hidden" name="list" value="7"></form>`;
    const f = pickSignupForm(extractForms(html, BASE))!;
    expect(f.action).toBe('https://devopsweekly.com/subscribe');
  });

  it('returns null when no form holds an email field', () => {
    expect(
      pickSignupForm(extractForms('<form action="/s"><input name="q"></form>', BASE)),
    ).toBeNull();
  });
});

describe('response classification', () => {
  const base = { emailFieldName: 'email' };

  it('a redirect to a success URL beats page text', () => {
    // garbageday.email lands on ?submission_success=true while the page carries
    // a Sentry config containing `subscribe_error_message`. The first classifier
    // called this successful signup REJECTED.
    expect(
      classifyResponse({
        ...base,
        status: 200,
        body: '<script>window.__AppGlobals__={"subscribe_error_message":"x"}</script>',
        finalUrl: 'https://www.garbageday.email/subscribe?submission_success=true',
      }),
    ).toBe('ACCEPTED');
  });

  it('a double opt-in confirmation page is acceptance', () => {
    expect(
      classifyResponse({
        ...base,
        status: 200,
        body: '<h1>Confirmation Required</h1>',
        finalUrl: 'https://pycoders.com/one-more-step',
      }),
    ).toBe('ACCEPTED');
  });

  it('a rendered Turnstile widget is a challenge', () => {
    expect(
      classifyResponse({
        ...base,
        status: 200,
        body: "<title>DD – Bot check</title><script>turnstile.render('#w')</script>",
        finalUrl: 'https://www.densediscovery.com/captcha.php',
      }),
    ).toBe('CAPTCHA_ON_SUBMIT');
  });

  it('a plain 403 error page is a rejection, not a challenge', () => {
    // All five Substack publications returned this, byte-identical, to the form
    // action their own page supplies. An earlier rule matched the
    // `challenge-platform` script reference Cloudflare injects into ordinary
    // pages and called every one of them a CAPTCHA — which would send the ladder
    // to a browser instead of recording that the endpoint said no.
    expect(
      classifyResponse({
        ...base,
        status: 403,
        body:
          '<title>Error - Substack</title><p>Something has gone terribly wrong :(</p>' +
          '<script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script>',
        finalUrl: 'https://importai.substack.com/api/v1/free?nojs=true',
      }),
    ).toBe('REJECTED');
  });

  it('a Cloudflare interstitial is a challenge, not a rejection', () => {
    expect(
      classifyResponse({
        ...base,
        status: 403,
        body: '<title>Just a moment...</title>',
        finalUrl: 'x',
      }),
    ).toBe('CAPTCHA_ON_SUBMIT');
  });

  it('the word captcha in vendor JS is not a challenge', () => {
    expect(
      classifyResponse({
        ...base,
        status: 200,
        body: '<script>var o={captcha:false};</script><p>Thanks for subscribing!</p>',
        finalUrl: 'https://x.test/',
      }),
    ).toBe('ACCEPTED');
  });

  it('success words buried in script cannot fake acceptance', () => {
    expect(
      classifyResponse({
        ...base,
        status: 200,
        body: '<script>var m="Thank you for subscribing";</script><p>Please try again.</p>',
        finalUrl: 'https://x.test/',
      }),
    ).toBe('REJECTED');
  });

  it('a 400 is a rejection', () => {
    expect(
      classifyResponse({
        ...base,
        status: 400,
        body: '<title>Subscribe error</title>',
        finalUrl: 'x',
      }),
    ).toBe('REJECTED');
  });

  it('the form echoed back with nothing else to say is a silent swallow', () => {
    // The dangerous one: a naive handler reads this as success forever.
    expect(
      classifyResponse({
        ...base,
        status: 200,
        body: '<form><input name="email" value=""></form>',
        finalUrl: 'https://x.test/',
      }),
    ).toBe('SILENTLY_SWALLOWED');
  });
});

describe('challenge detection (shared by rung 3 and the pre-screen)', () => {
  it('recognises the interstitial that cost a browser run', () => {
    // creatorscience.com, measured: a plain GET returns this. Learning it here
    // instead of after a Chromium launch is the whole point of the pre-screen.
    const html =
      '<title>Just a moment...</title><script src="/cdn-cgi/challenge-platform/h/g/orchestrate/chl_page/v1"></script>';
    expect(isChallengePage(html)).toBe(true);
  });

  it('does not call an ordinary Cloudflare-served page a challenge', () => {
    // Cloudflare injects its challenge scripts into ordinary pages too. Matching
    // the marker alone is the same over-match that once labelled five plain
    // Substack 403s as CAPTCHAs — a real interstitial has no form on it.
    //
    // The fixture carries `__cf_chl` specifically: an earlier draft used only
    // `challenge-platform`, which the predicate does not test for, so the
    // assertion passed without exercising the clause it was written to defend.
    const html =
      '<title>Real Publisher</title><form method="post"><input type="email" name="email"></form>' +
      '<script>window.__cf_chl_opt = {};</script>';
    expect(isChallengePage(html)).toBe(false);
  });

  it('a challenge with no form is caught by the marker clause', () => {
    // The other half of the same rule, so both directions are pinned.
    expect(isChallengePage('<html><script>window.__cf_chl_opt={};</script></html>')).toBe(true);
  });

  it('does not fire on an ordinary page', () => {
    expect(isChallengePage('<title>Home</title><p>Welcome</p>')).toBe(false);
  });
});
