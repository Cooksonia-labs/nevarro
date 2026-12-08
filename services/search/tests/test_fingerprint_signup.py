"""The fingerprint classifier must distinguish four things that look alike.

Every case here is a *discrimination* test: it pins the boundary between two
verdicts that a naive implementation collapses. The one that matters most is
CAPTCHA-on-page vs CAPTCHA-in-form — conflating them is precisely the 3.7x
overcount recorded in `followups/generic-form-handler-estimate.md`.
"""

from __future__ import annotations

import importlib.util
from pathlib import Path

_SPEC = importlib.util.spec_from_file_location(
    "fingerprint_signup",
    Path(__file__).resolve().parents[1] / "scripts" / "fingerprint_signup.py",
)
fp = importlib.util.module_from_spec(_SPEC)
assert _SPEC.loader is not None
_SPEC.loader.exec_module(fp)


def verdict(html: str) -> str:
    """Call the *production* classifier. Never re-implement it here.

    The first draft of this file duplicated the classification logic. Every test
    passed, and rewriting the real classifier to the known-wrong page-scoped
    version left the suite green — the tests were grading a copy. `classify()`
    exists as a pure function so this helper can be a one-liner.
    """
    return fp.classify(html)["verdict"]


PLAIN_FORM = """
<html><body>
  <form action="/subscribe" method="post">
    <input type="email" name="email">
    <input type="hidden" name="csrf_token" value="abc123">
    <button type="submit">Sign up</button>
  </form>
</body></html>
"""

# Same form. The CAPTCHA is a site-wide contact widget in the footer, nowhere
# near the signup. This is the 19-of-78 false-positive class.
CAPTCHA_ELSEWHERE = """
<html><body>
  <form action="/subscribe" method="post">
    <input type="email" name="email">
  </form>
  <footer>
    <form action="/contact"><div class="g-recaptcha" data-sitekey="k"></div></form>
    <script src="https://www.google.com/recaptcha/api.js"></script>
  </footer>
</body></html>
"""

CAPTCHA_INSIDE = """
<html><body>
  <form action="/subscribe" method="post">
    <input type="email" name="email">
    <div class="g-recaptcha" data-sitekey="k"></div>
  </form>
</body></html>
"""


def test_plain_form_is_postable():
    assert verdict(PLAIN_FORM) == "FORM_OK_NO_CAPTCHA"


def test_captcha_outside_the_signup_form_does_not_condemn_it():
    """The distinction the whole T2 estimate rests on.

    A classifier that greps the page for `recaptcha` returns CAPTCHA_IN_FORM here
    and silently removes a postable publication from the buildable set.
    """
    assert verdict(CAPTCHA_ELSEWHERE) == "FORM_OK_CAPTCHA_ON_PAGE"


def test_captcha_inside_the_signup_form_is_caught():
    assert verdict(CAPTCHA_INSIDE) == "CAPTCHA_IN_FORM"


def test_page_scope_and_form_scope_disagree_on_the_same_document():
    """Pins that the two scopes are genuinely computed separately.

    If `blob` collection ever leaks page-level tags into the form's blob, this
    fails while the coarser assertions above still pass.
    """
    result = fp.classify(CAPTCHA_ELSEWHERE)
    assert result["pageCaptcha"]["present"] is True
    assert result["emailForms"][0]["captcha"]["present"] is False


def test_recaptcha_v3_is_not_reported_as_an_interactive_widget():
    """v3 gets a token with no user interaction; v2 renders a checkbox.

    Treating them alike is what turns a postable form into a false T4.
    """
    v3 = fp._classify_captcha('<script src="https://www.google.com/recaptcha/api.js?render=SITEKEY">')
    v2 = fp._classify_captcha('<div class="g-recaptcha" data-sitekey="SITEKEY"></div>')
    assert v3["mode"] == "score_or_invisible"
    assert v2["mode"] == "interactive_v2"


def test_hidden_fields_are_carried_not_dropped():
    """Dropping hidden fields is the most common reason a hand-rolled POST fails."""
    form = fp.classify(PLAIN_FORM)["emailForms"][0]
    assert form["hiddenNames"] == ["csrf_token"]
    assert form["hiddenFieldCount"] == 1


def test_text_input_named_email_counts_as_an_email_field():
    """Mailchimp ships `type="text" name="EMAIL"`; requiring type=email misses it."""
    html = '<form action="/s"><input type="text" name="EMAIL"></form>'
    assert verdict(html) == "FORM_OK_NO_CAPTCHA"


def test_form_without_any_email_field_is_not_a_signup_form():
    html = '<form action="/search"><input type="text" name="q"></form>'
    assert verdict(html) == "NO_EMAIL_FORM"


def test_spa_shell_is_distinguished_from_a_plain_missing_form():
    """Different remedies: a headless render fixes one, nothing fixes the other."""
    assert verdict('<html><body><div id="root"></div></body></html>') == "SPA_NO_FORM"
    assert verdict("<html><body><p>no form here</p></body></html>") == "NO_EMAIL_FORM"
