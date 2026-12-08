"""Never fill a honeypot, and never mistake one for the email field.

The markup below is transcribed from `devopsweekly.com`'s live Mailchimp embed,
not invented. It is the shape that broke the first draft of the harness: the
decoy is `type="email"`, is named `b_email`, and appears *before* the real
`MERGE0` field — so "take the first type=email input" fills the trap, and the
publisher bins the signup while returning a perfectly ordinary 200.

That failure is invisible from the response, which is exactly why it has to be
a test rather than something noticed later in the numbers.
"""

from __future__ import annotations

import importlib.util
from pathlib import Path

_SPEC = importlib.util.spec_from_file_location(
    "submit_sample", Path(__file__).resolve().parents[1] / "scripts" / "submit_sample.py"
)
ss = importlib.util.module_from_spec(_SPEC)
assert _SPEC.loader is not None
_SPEC.loader.exec_module(ss)


# Transcribed from the live page, attribute for attribute.
MAILCHIMP = """
<form action="https://devopsweekly.us2.list-manage.com/subscribe/post" method="post">
  <input type="hidden" name="u" value="b6635e37e35fa5eff0c2a947a">
  <input type="hidden" name="id" value="a63f24d068">
  <input type="text"  name="b_name"  tabindex="-1" value="" placeholder="Freddie" id="b_name">
  <input type="email" name="b_email" tabindex="-1" value="" placeholder="youremail@gmail.com" id="b_email">
  <div class="mergeRow mergeRow-email" id="mergeRow-0">
    <input type="email" name="MERGE0" id="MERGE0" size="25" value="">
  </div>
</form>
"""


def _form(html: str) -> dict:
    g = ss.FormGrab()
    g.feed(html)
    return g.forms[0]


def test_the_real_email_field_is_chosen_over_the_decoy():
    """The whole point. `b_email` is type=email and comes first; MERGE0 is real."""
    chosen = ss.pick_email_field(_form(MAILCHIMP)["fields"])
    assert chosen is not None
    assert chosen["name"] == "MERGE0"


def test_a_decoy_named_email_does_not_beat_the_real_field():
    """The case the honeypot filter in `pick_email_field` actually carries.

    On the Mailchimp markup above, the exact-name preference alone already picks
    `MERGE0` — removing the honeypot filter leaves that test green, so it does
    not prove the filter does anything. Here the decoy holds the *best* name,
    `email`, and only the filter can reject it.
    """
    html = """
    <form action="/s" method="post">
      <input type="email" name="email" tabindex="-1" value="">
      <input type="email" name="subscriber_email" value="">
    </form>
    """
    chosen = ss.pick_email_field(_form(html)["fields"])
    assert chosen is not None
    assert chosen["name"] == "subscriber_email"

    payload, honeypots, email_name = ss.build_payload(_form(html), "probe@example.com")
    assert email_name == "subscriber_email"
    assert payload["email"] == "", "the decoy must ship empty"
    assert honeypots == ["email"]


def test_both_mailchimp_decoys_are_recognised():
    fields = _form(MAILCHIMP)["fields"]
    by_name = {f["name"]: f for f in fields}
    assert ss.is_honeypot(by_name["b_email"]) is True
    assert ss.is_honeypot(by_name["b_name"]) is True
    assert ss.is_honeypot(by_name["MERGE0"]) is False


def test_decoys_are_carried_but_left_empty():
    """Carried verbatim so the payload matches a browser's; empty so it stays a pass."""
    payload, honeypots, email_name = ss.build_payload(_form(MAILCHIMP), "probe@example.com")
    assert email_name == "MERGE0"
    assert payload["MERGE0"] == "probe@example.com"
    assert payload["b_email"] == ""
    assert payload["b_name"] == ""
    assert set(honeypots) == {"b_email", "b_name"}


def test_hidden_fields_are_carried_verbatim():
    """Dropping `u`/`id` is the most common reason a hand-rolled Mailchimp post fails."""
    payload, _, _ = ss.build_payload(_form(MAILCHIMP), "probe@example.com")
    assert payload["u"] == "b6635e37e35fa5eff0c2a947a"
    assert payload["id"] == "a63f24d068"


def test_tabindex_minus_one_alone_marks_a_decoy():
    """A field no keyboard user can reach cannot have been filled by a human."""
    f = {
        "tag": "input", "type": "text", "name": "website", "id": "", "value": "",
        "placeholder": "", "checked": False, "style": "", "class": "", "tabindex": "-1",
        "ariaHidden": "",
    }
    assert ss.is_honeypot(f) is True


def test_gravity_forms_new_password_decoy():
    """`lastweekinaws.com` ships `<input name=input_6 type=text autocomplete=new-password>`
    with no placeholder and no label. A signup form has no password field."""
    f = {
        "tag": "input", "type": "text", "name": "input_6", "id": "input_1_6", "value": "",
        "placeholder": "", "checked": False, "style": "", "class": "", "tabindex": "",
        "ariaHidden": "", "autocomplete": "new-password",
    }
    assert ss.is_honeypot(f) is True


def test_a_normal_field_is_not_flagged():
    """The guard must not be so eager it empties real fields."""
    f = {
        "tag": "input", "type": "email", "name": "email", "id": "email", "value": "",
        "placeholder": "you@example.com", "checked": False, "style": "", "class": "form-input",
        "tabindex": "0", "ariaHidden": "", "autocomplete": "email",
    }
    assert ss.is_honeypot(f) is False
    assert ss.pick_email_field([f])["name"] == "email"


def test_css_hidden_and_aria_hidden_decoys():
    base = {
        "tag": "input", "type": "text", "name": "x", "id": "", "value": "", "placeholder": "",
        "checked": False, "style": "", "class": "", "tabindex": "", "ariaHidden": "",
        "autocomplete": "",
    }
    assert ss.is_honeypot({**base, "style": "display: none"}) is True
    assert ss.is_honeypot({**base, "ariaHidden": "true"}) is True
    assert ss.is_honeypot({**base, "name": "_mc4wp_honeypot"}) is True


def test_unchecked_boxes_are_omitted_like_a_browser_would():
    html = """
    <form action="/s" method="post">
      <input type="email" name="email" value="">
      <input type="checkbox" name="optin_a" value="1">
      <input type="checkbox" name="optin_b" value="1" checked>
    </form>
    """
    payload, _, _ = ss.build_payload(_form(html), "p@e.com")
    assert "optin_a" not in payload
    assert payload["optin_b"] == "1"


# ── Response classification ────────────────────────────────────────────────
# Every fixture below is the real shape observed in the live ten-site run.
# The first draft misjudged four of ten by keyword-matching whole pages.


def test_redirect_to_a_success_url_beats_page_text():
    """`garbageday.email` (beehiiv) lands on `?submission_success=true`.

    The page it renders contains a Sentry config with `subscribe_error_message`
    in it, so a naive error-keyword scan called a successful signup REJECTED.
    """
    body = '<script>window.__AppGlobals__={"subscribe_error_message":"x"}</script>'
    out = ss.classify(200, body, False, "https://www.garbageday.email/subscribe?submission_success=true")
    assert out == "ACCEPTED"


def test_double_optin_confirmation_page_is_acceptance():
    """`pycoders.com` redirects to /one-more-step titled 'Confirmation Required'."""
    out = ss.classify(200, "<h1>Confirmation Required</h1>", False, "https://pycoders.com/one-more-step")
    assert out == "ACCEPTED"


def test_a_real_turnstile_challenge_is_caught():
    """`densediscovery.com` renders an actual widget after the POST."""
    body = "<title>DD – Bot check</title><script>turnstile.render('#turnstile-widget')</script>"
    assert ss.classify(200, body, False, "") == "CAPTCHA_ON_SUBMIT"


def test_cloudflare_interstitial_is_a_challenge_not_a_rejection():
    """`nodeweekly.com` got a 403 'Just a moment...' — a challenge, not a refusal."""
    assert ss.classify(403, "<title>Just a moment...</title>", False, "") == "CAPTCHA_ON_SUBMIT"


def test_the_word_captcha_in_vendor_js_is_not_a_challenge():
    """The discrimination that matters: mentioning it is not rendering it."""
    body = '<script>var opts={captcha:false,recaptchaKey:null};</script><p>Thanks for subscribing!</p>'
    assert ss.classify(200, body, False, "") == "ACCEPTED"


def test_a_genuine_error_page_is_rejected():
    """`console.dev` returned 400 with a 'Subscribe error' title."""
    assert ss.classify(400, "<title>Subscribe error</title>", False, "") == "REJECTED"


def test_script_content_cannot_fake_success():
    """Success words buried in JS must not count as page copy."""
    body = '<script>var m="Thank you for subscribing";</script><p>Please try again.</p>'
    assert ss.classify(200, body, False, "") == "REJECTED"
