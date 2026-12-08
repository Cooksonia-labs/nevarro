"""Submit ten real signup forms and classify what actually happens.

A GET says 160 of 237 publications expose a postable form. That is an upper
bound on *reachability*, not a measurement of acceptance: honeypots, CSRF-to-
session binding and server-side validation are only observable by POSTing.

This posts **one** signup per publication, to a Nevarro-owned probe address,
and classifies the response into the four outcomes that matter:

  ACCEPTED            a success signal in the response
  REJECTED            an explicit error, or a 4xx/5xx
  SILENTLY_SWALLOWED  200, no success signal, form echoed back — the dangerous
                      one, because a naive handler reads it as success
  CAPTCHA_ON_SUBMIT   a challenge only visible after posting

**A 200 proves nothing about being on a list.** The response class is the
cheap half of the answer; the mailbox is the real one.

Client choice is deliberate. Feeds are fetched by node in production, so a
python feed measurement was worthless. Signup POSTs go through
`app/http_client.py` `post_form`, which is python `urllib` — so python *is* the
executing path here, and this harness uses the same UA the fixed `post_form`
now sends.

Rules held:
  - honest UA, `robots.txt` honoured before the GET, one POST per publication
  - a long delay between publications; nothing runs concurrently
  - every field carried **verbatim** from the page, with only the email filled.
    That is also what keeps honeypots safe: a decoy field ships with an empty
    value and is carried forward empty, so it is never filled by construction.
  - hosts that challenged an earlier probe are excluded upstream, not here.
"""

from __future__ import annotations

import argparse
import http.cookiejar
import json
import re
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path

UA = "NevarroNewsletterSignup/1.0 (+https://nevarroapp.com/bot)"
TIMEOUT = 20.0
MAX_BYTES = 1_500_000
BETWEEN_SITES = 25.0

REPO = Path(__file__).resolve().parents[3]
DEFAULT_OUT = REPO / "services/search/data/submit_sample.json"

_ssl_ctx = ssl.create_default_context()

SUCCESS = re.compile(
    r"thank you|thanks for|check your (inbox|email)|confirm your (subscription|email)|"
    r"almost done|you'?re (now )?subscribed|subscription confirmed|verify your email|"
    r"we'?ve sent|has been added|success",
    re.I,
)
ERROR = re.compile(
    r"invalid email|already subscribed|error|failed|not allowed|forbidden|"
    r"try again|required field|blocked",
    re.I,
)
CAPTCHA = re.compile(
    r"g-recaptcha|grecaptcha|hcaptcha|cf-turnstile|challenges\.cloudflare|"
    r"just a moment|captcha",
    re.I,
)
# Decoys. Carried verbatim (empty) — listed only so the report can say they were seen.
HONEYPOT_HINT = re.compile(r"honeypot|hp_|_hp|bot[-_]?field|leave.?blank|url_check", re.I)


class FormGrab(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.forms: list[dict] = []
        self._stack: list[dict] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        a = {k: (v or "") for k, v in attrs}
        if tag == "form":
            self._stack.append(
                {"action": a.get("action", ""), "method": (a.get("method") or "get").lower(), "fields": []}
            )
            return
        if not self._stack:
            return
        if tag in ("input", "textarea", "select"):
            self._stack[-1]["fields"].append(
                {
                    "tag": tag,
                    "type": (a.get("type") or "text").lower(),
                    "name": a.get("name", ""),
                    "id": a.get("id", ""),
                    "value": a.get("value", ""),
                    "placeholder": a.get("placeholder", ""),
                    "checked": "checked" in a,
                    "style": a.get("style", ""),
                    "class": a.get("class", ""),
                    "tabindex": a.get("tabindex", ""),
                    "ariaHidden": a.get("aria-hidden", ""),
                    "autocomplete": a.get("autocomplete", ""),
                }
            )

    def handle_endtag(self, tag: str) -> None:
        if tag == "form" and self._stack:
            self.forms.append(self._stack.pop())


def is_honeypot(f: dict) -> bool:
    """A decoy the real user never sees, which must be submitted empty.

    `tabindex="-1"` is the strongest tell and the one that matters most here:
    a field removed from the tab order cannot be reached by a keyboard user, so
    a value in it did not come from a human. Mailchimp's embed ships exactly
    that — `b_name` / `b_email`, both `tabindex="-1"`, both *before* the real
    `MERGE0` field, and `b_email` is `type="email"`. Any rule that takes the
    first `type=email` input fills the trap and gets the submission binned.
    """
    blob = " ".join((f["name"], f["id"], f["class"]))
    if HONEYPOT_HINT.search(blob):
        return True
    if f.get("tabindex", "").strip() == "-1":
        return True
    if re.match(r"^b_[a-z]", f["name"], re.I):  # mailchimp bot-trap convention
        return True
    # Gravity Forms hides its trap behind `autocomplete="new-password"` on a bare
    # text input — no placeholder, no label. A real signup form has no password.
    if f["type"] == "text" and f.get("autocomplete", "").lower() == "new-password":
        return True
    style = f.get("style", "").replace(" ", "").lower()
    if "display:none" in style or "visibility:hidden" in style:
        return True
    return f.get("ariaHidden", "").lower() == "true"


# Names real signup forms use, most specific first. Checked before any fuzzy match.
EMAIL_NAMES = ("email_address", "merge0", "email", "e-mail", "mail", "user_email", "subscriber_email")


def is_email_field(f: dict) -> bool:
    if is_honeypot(f):
        return False
    if f["type"] == "email":
        return True
    if f["tag"] != "input" or f["type"] not in ("text", ""):
        return False
    return bool(re.search(r"email|e-mail", f["name"] + " " + f["id"] + " " + f["placeholder"], re.I))


def pick_email_field(fields: list[dict]) -> dict | None:
    """Choose the field a human would type into, never a decoy."""
    live = [f for f in fields if f["name"] and not is_honeypot(f)]
    exact = [f for f in live if f["name"].lower() in EMAIL_NAMES]
    if exact:
        return next((f for f in exact if f["type"] == "email"), exact[0])
    typed = [f for f in live if f["type"] == "email"]
    if typed:
        return typed[0]
    fuzzy = [f for f in live if is_email_field(f)]
    return fuzzy[0] if fuzzy else None


def build_payload(form: dict, email: str) -> tuple[dict[str, str], list[str], str | None]:
    """Carry every field verbatim; fill only the email. Returns (payload, honeypots, email_name)."""
    payload: dict[str, str] = {}
    honeypots: list[str] = []
    email_name: str | None = None
    for f in form["fields"]:
        name = f["name"]
        if not name or f["type"] in ("submit", "button", "image", "reset", "file"):
            continue
        if f["type"] in ("checkbox", "radio") and not f["checked"]:
            continue  # unchecked controls are not submitted by a browser either
        if is_honeypot(f):
            honeypots.append(name)
        payload[name] = f["value"]  # verbatim — decoys stay empty
    chosen = pick_email_field(form["fields"])
    if chosen:
        email_name = chosen["name"]
        payload[email_name] = email
    return payload, honeypots, email_name


def robots_ok(url: str) -> bool:
    p = urllib.parse.urlparse(url)
    rp = urllib.robotparser.RobotFileParser()
    try:
        req = urllib.request.Request(
            f"{p.scheme}://{p.netloc}/robots.txt", headers={"User-Agent": UA}, method="GET"
        )
        with urllib.request.urlopen(req, timeout=TIMEOUT, context=_ssl_ctx) as r:
            rp.parse(r.read(MAX_BYTES).decode("utf-8", "replace").splitlines())
    except Exception:
        return True
    return rp.can_fetch(UA, url)


# A real challenge renders a widget or a interstitial. The bare word "captcha"
# inside 100KB of vendor JS is not evidence of one — matching it is the same
# page-scope-vs-form-scope conflation that inflated the Phase 1 CAPTCHA count
# 4.5x, repeated at submit time.
REAL_CHALLENGE = re.compile(
    r"turnstile\.render|grecaptcha\.(render|execute)|hcaptcha\.render|"
    r"just a moment|cf-browser-verification|challenge-platform|"
    r"<title>[^<]*(bot check|attention required|captcha)",
    re.I,
)
# Success is far more reliably signalled by where you ended up than by page text.
URL_SUCCESS = re.compile(
    r"success|thank|confirm|one-more-step|almost|check-?your-?email|subscribed|welcome", re.I
)
SCRIPTY = re.compile(r"<(script|style)[^>]*>[\s\S]*?</\1>", re.I)


def visible_text(body: str) -> str:
    """Page text with script/style stripped — vendor JS is not page copy."""
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", SCRIPTY.sub(" ", body)))


def classify(status: int | None, body: str, echoed_form: bool, final_url: str = "") -> str:
    if status is None:
        return "NETWORK_ERROR"
    if REAL_CHALLENGE.search(body[:40000]):
        return "CAPTCHA_ON_SUBMIT"
    if status >= 400:
        return "REJECTED"
    # A redirect to a success-shaped URL is the strongest signal available.
    if URL_SUCCESS.search(final_url):
        return "ACCEPTED"
    text = visible_text(body)[:20000]
    if SUCCESS.search(text):
        return "ACCEPTED"
    if 300 <= status < 400:
        return "ACCEPTED_REDIRECT"
    if ERROR.search(text):
        return "REJECTED"
    if echoed_form:
        return "SILENTLY_SWALLOWED"
    return "UNCLEAR_200"


def run_one(domain: str, signup_url: str, email: str, dry: bool) -> dict:
    out: dict = {"domain": domain, "signupUrl": signup_url, "outcome": None}
    if not robots_ok(signup_url):
        out["outcome"] = "ROBOTS_DISALLOWED"
        return out

    jar = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))

    try:
        req = urllib.request.Request(signup_url, headers={"User-Agent": UA}, method="GET")
        with opener.open(req, timeout=TIMEOUT) as r:
            html = r.read(MAX_BYTES).decode("utf-8", "replace")
            page_url = r.geturl()
    except Exception as e:
        out["outcome"] = "GET_FAILED"
        out["error"] = f"{type(e).__name__}"
        return out

    grab = FormGrab()
    try:
        grab.feed(html)
    except Exception:
        pass
    forms = [f for f in grab.forms if any(is_email_field(x) for x in f["fields"])]
    if not forms:
        out["outcome"] = "NO_FORM_ON_REFETCH"
        return out

    form = max(forms, key=lambda f: len(f["fields"]))
    payload, honeypots, email_name = build_payload(form, email)
    action = urllib.parse.urljoin(page_url, form["action"] or "")
    out.update(
        {
            "action": action,
            "method": form["method"],
            "fieldsCarried": len(payload),
            "emailField": email_name,
            "honeypotsLeftEmpty": honeypots,
            "cookiesFromGet": len(jar),
        }
    )
    if dry:
        out["outcome"] = "DRY_RUN"
        out["payloadKeys"] = sorted(payload)
        return out

    body = urllib.parse.urlencode(payload).encode()
    try:
        preq = urllib.request.Request(
            action,
            data=body if form["method"] == "post" else None,
            method="POST" if form["method"] == "post" else "GET",
            headers={
                "User-Agent": UA,
                "Content-Type": "application/x-www-form-urlencoded",
                "Referer": page_url,
                "Accept": "text/html,application/xhtml+xml",
            },
        )
        if form["method"] != "post":
            preq = urllib.request.Request(
                action + ("&" if "?" in action else "?") + urllib.parse.urlencode(payload),
                method="GET",
                headers={"User-Agent": UA, "Referer": page_url},
            )
        with opener.open(preq, timeout=TIMEOUT) as r:
            resp_body = r.read(MAX_BYTES).decode("utf-8", "replace")
            out["status"] = r.status
            out["finalUrl"] = r.geturl()
    except urllib.error.HTTPError as e:
        out["status"] = e.code
        resp_body = e.read(MAX_BYTES).decode("utf-8", "replace") if e.fp else ""
    except Exception as e:
        out["status"] = None
        out["error"] = type(e).__name__
        resp_body = ""

    echoed = bool(email_name and re.search(re.escape(email_name), resp_body[:20000]))
    out["outcome"] = classify(out.get("status"), resp_body, echoed, out.get("finalUrl", ""))
    out["responseBytes"] = len(resp_body)
    snippet = re.sub(r"<[^>]+>", " ", resp_body[:20000])
    snippet = re.sub(r"\s+", " ", snippet).strip()
    out["snippet"] = snippet[:300]
    return out


TARGETS = [
    ("devopsweekly.com", "mailchimp (list-manage)"),
    ("garbageday.email", "beehiiv (/create)"),
    ("nesslabs.com", "convertkit (app.kit.com)"),
    ("nodeweekly.com", "cooperpress"),
    ("pycoders.com", "bespoke — django csrfmiddlewaretoken"),
    ("sreweekly.com", "bespoke — named mailchimp honeypot"),
    ("lastweekinaws.com", "bespoke — gravity forms + akismet"),
    ("console.dev", "bespoke — minimal, no hidden fields"),
    ("awealthofcommonsense.com", "bespoke — wordpress mc4wp"),
    ("densediscovery.com", "bespoke — action=captcha.php"),
]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--email", required=True)
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--only", default="")
    args = ap.parse_args()

    fp = json.loads((REPO / "services/search/data/signup_fingerprint.json").read_text())
    url_of = {r["domain"]: r["signupUrl"] for r in fp["rows"]}

    targets = TARGETS
    if args.only:
        want = {d.strip() for d in args.only.split(",")}
        targets = [t for t in TARGETS if t[0] in want]

    mode = "DRY RUN — nothing will be submitted" if args.dry_run else "LIVE — real signups"
    print(f"{mode}\nprobe address: {args.email}\n")

    results = []
    for i, (domain, platform) in enumerate(targets, 1):
        if i > 1 and not args.dry_run:
            time.sleep(BETWEEN_SITES)
        res = run_one(domain, url_of.get(domain, f"https://{domain}"), args.email, args.dry_run)
        res["platform"] = platform
        results.append(res)
        extra = ""
        if res.get("honeypotsLeftEmpty"):
            extra += f"  honeypots={res['honeypotsLeftEmpty']}"
        if res.get("fieldsCarried") is not None:
            extra += f"  fields={res['fieldsCarried']}"
        print(f"  [{i}/{len(targets)}] {domain:28s} {platform:34s} {res['outcome']}{extra}")
        sys.stdout.flush()

    doc = {
        "measuredAt": datetime.now(timezone.utc).isoformat(),
        "probeAddress": args.email,
        "userAgent": UA,
        "dryRun": args.dry_run,
        "boundary": "Probe mail validates a recipe. It is never fanned out and never becomes any reader's copy of an edition.",
        "caveat": "A response class is not list membership. Only mail arriving at the probe address proves the signup worked.",
        "rows": results,
    }
    args.out.write_text(json.dumps(doc, indent=2) + "\n")
    counts: dict[str, int] = {}
    for r in results:
        counts[r["outcome"]] = counts.get(r["outcome"], 0) + 1
    print(f"\nwrote {args.out}")
    for k, v in sorted(counts.items(), key=lambda kv: -kv[1]):
        print(f"  {k:22s} {v}")


if __name__ == "__main__":
    main()
