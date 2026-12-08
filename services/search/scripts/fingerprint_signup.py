"""Read-only signup-page fingerprint.

Answers one question per publication: **is there a form we could POST, and does a
CAPTCHA actually sit inside it?**

The tier counts in `docs/ACCOUNT-ARCHITECTURE.md` (T1 80 / T2 83 / T3 34 / T4 48)
and the "~27 rows carry a CAPTCHA script" figure came from a fingerprinting pass
whose *output was never committed*, so neither is reproducible from the repo.
This script is that pass, written down, so the numbers have a provenance.

Good-citizen rules, all load-bearing:

- One honest `User-Agent` naming Nevarro and a contact URL. Never a browser UA.
- `robots.txt` is fetched per host and honoured; a disallowed URL is recorded as
  `ROBOTS_DISALLOWED` and **not** fetched.
- One request per host, serialised behind a per-host lock with a fixed delay.
- `GET` only. **Nothing is ever submitted.** A GET cannot see honeypots or CSRF
  binding, so "form present" is not "submit succeeds" — that distinction is the
  whole point of the probe-verification phase and must not be blurred here.

Usage:  python3 services/search/scripts/fingerprint_signup.py [--limit N] [--out PATH]
"""

from __future__ import annotations

import argparse
import json
import re
import ssl
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path

PROBE_VERSION = 2
UA = "NevarroBot/1.0 (+https://nevarroapp.com/bot; newsletter signup capability probe)"
TIMEOUT = 15.0
MAX_BYTES = 2_000_000
PER_HOST_DELAY = 1.0
CONCURRENCY = 6
_SETTINGS = {"delay": PER_HOST_DELAY}

REPO = Path(__file__).resolve().parents[3]
SEED = REPO / "services/search/data/seed_newsletters.json"
DEFAULT_OUT = REPO / "services/search/data/signup_fingerprint.json"

# Markers, grouped so the *kind* of CAPTCHA survives into the output. Kind
# matters more than presence: a v2 checkbox blocks a POST, a v3 score-only
# integration usually does not.
CAPTCHA_PATTERNS = {
    "recaptcha": re.compile(r"google\.com/recaptcha|g-recaptcha|grecaptcha", re.I),
    "hcaptcha": re.compile(r"hcaptcha\.com|h-captcha", re.I),
    "turnstile": re.compile(r"challenges\.cloudflare\.com|cf-turnstile", re.I),
}
# v3 / invisible are score-based: the page gets a token without user interaction.
RECAPTCHA_V3 = re.compile(r"recaptcha/api\.js\?render=(?!explicit)|grecaptcha\.execute", re.I)
RECAPTCHA_INVISIBLE = re.compile(r'data-size\s*=\s*["\']invisible["\']', re.I)

EMAIL_NAME = re.compile(r"email|e-mail|EMAIL", re.I)
SPA_MARKER = re.compile(r"__NEXT_DATA__|window\.__NUXT__|id=[\"']root[\"']|data-reactroot", re.I)


class FormScanner(HTMLParser):
    """Collect every <form>, the inputs inside it, and CAPTCHA markers by scope.

    `convert_charrefs` stays on; we only ever look at tags and attributes.
    """

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.forms: list[dict] = []
        self._stack: list[dict] = []
        self.page_captcha_blob: list[str] = []

    def _attr_blob(self, tag: str, attrs: list[tuple[str, str | None]]) -> str:
        return tag + " " + " ".join(f'{k}="{v or ""}"' for k, v in attrs)

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        a = dict(attrs)
        blob = self._attr_blob(tag, attrs)
        self.page_captcha_blob.append(blob)
        if tag == "form":
            self._stack.append(
                {
                    "action": a.get("action") or "",
                    "method": (a.get("method") or "get").lower(),
                    "inputs": [],
                    "blob": [blob],
                }
            )
            return
        if self._stack:
            self._stack[-1]["blob"].append(blob)
            if tag in ("input", "select", "textarea", "button"):
                self._stack[-1]["inputs"].append(
                    {
                        "tag": tag,
                        "type": (a.get("type") or "").lower(),
                        "name": a.get("name") or "",
                        "id": a.get("id") or "",
                        "placeholder": a.get("placeholder") or "",
                        "value": a.get("value") or "",
                        "hidden_style": "display:none" in (a.get("style") or "").replace(" ", ""),
                    }
                )

    def handle_endtag(self, tag: str) -> None:
        if tag == "form" and self._stack:
            self.forms.append(self._stack.pop())


def _classify_captcha(blob: str) -> dict:
    kinds = [k for k, p in CAPTCHA_PATTERNS.items() if p.search(blob)]
    if not kinds:
        return {"present": False, "kinds": [], "mode": None}
    mode = None
    if "recaptcha" in kinds:
        if RECAPTCHA_V3.search(blob) or RECAPTCHA_INVISIBLE.search(blob):
            mode = "score_or_invisible"
        else:
            mode = "interactive_v2"
    elif "hcaptcha" in kinds or "turnstile" in kinds:
        # Both render a widget by default; Turnstile has a managed/non-interactive
        # mode we cannot tell apart from markup alone.
        mode = "widget_default"
    return {"present": True, "kinds": kinds, "mode": mode}


def _is_email_input(i: dict) -> bool:
    if i["type"] == "email":
        return True
    if i["tag"] != "input":
        return False
    if i["type"] not in ("", "text"):
        return False
    return bool(EMAIL_NAME.search(i["name"] + " " + i["id"] + " " + i["placeholder"]))


_host_locks: dict[str, threading.Lock] = {}
_host_locks_guard = threading.Lock()
_robots_cache: dict[str, urllib.robotparser.RobotFileParser | None] = {}
_robots_guard = threading.Lock()
_ssl_ctx = ssl.create_default_context()


def _lock_for(host: str) -> threading.Lock:
    with _host_locks_guard:
        return _host_locks.setdefault(host, threading.Lock())


def _robots_for(scheme: str, host: str) -> urllib.robotparser.RobotFileParser | None:
    with _robots_guard:
        if host in _robots_cache:
            return _robots_cache[host]
    rp = urllib.robotparser.RobotFileParser()
    rp.set_url(f"{scheme}://{host}/robots.txt")
    try:
        req = urllib.request.Request(
            f"{scheme}://{host}/robots.txt", headers={"User-Agent": UA}, method="GET"
        )
        with urllib.request.urlopen(req, timeout=TIMEOUT, context=_ssl_ctx) as resp:
            rp.parse(resp.read(MAX_BYTES).decode("utf-8", "replace").splitlines())
    except Exception:
        # No robots.txt, or unreachable. Absence is permission by convention.
        rp = None
    with _robots_guard:
        _robots_cache[host] = rp
    return rp


def classify(html: str) -> dict:
    """Pure: raw HTML in, verdict + evidence out. No network.

    This is the whole judgement of the probe and it lives in one function on
    purpose — `probe()` must not re-implement any of it, or the tests stop
    covering the code that actually runs. (An earlier draft duplicated this
    logic in the test file; neutralising the real classifier left the suite
    green, which is exactly the failure mode this shape prevents.)
    """
    scanner = FormScanner()
    try:
        scanner.feed(html)
    except Exception:
        pass

    page_blob = " ".join(scanner.page_captcha_blob)
    page_captcha = _classify_captcha(page_blob)

    email_forms = []
    for f in scanner.forms:
        if any(_is_email_input(i) for i in f["inputs"]):
            form_blob = " ".join(f["blob"])
            hidden = [
                i
                for i in f["inputs"]
                if i["type"] == "hidden" or (i["tag"] == "input" and i["hidden_style"])
            ]
            email_forms.append(
                {
                    "action": f["action"],
                    "method": f["method"],
                    "inputCount": len(f["inputs"]),
                    "hiddenFieldCount": len(hidden),
                    "hiddenNames": [i["name"] for i in hidden if i["name"]][:12],
                    "captcha": _classify_captcha(form_blob),
                }
            )

    spa = bool(SPA_MARKER.search(html))
    if not email_forms:
        verdict = "SPA_NO_FORM" if spa else "NO_EMAIL_FORM"
    elif any(f["captcha"]["present"] for f in email_forms):
        verdict = "CAPTCHA_IN_FORM"
    elif page_captcha["present"]:
        verdict = "FORM_OK_CAPTCHA_ON_PAGE"
    else:
        verdict = "FORM_OK_NO_CAPTCHA"

    return {
        "verdict": verdict,
        "pageCaptcha": page_captcha,
        "emailFormCount": len(email_forms),
        "emailForms": email_forms,
        "spaMarkers": spa,
    }


def probe(row: dict) -> dict:
    url = row.get("signup_url") or f"https://{row['domain']}"
    out = {
        "domain": row["domain"],
        "catalogProvider": row.get("provider"),
        "signupUrl": url,
        "status": None,
        "verdict": None,
    }
    parsed = urllib.parse.urlparse(url)
    host = parsed.netloc
    scheme = parsed.scheme or "https"

    rp = _robots_for(scheme, host)
    if rp is not None and not rp.can_fetch(UA, url):
        out["verdict"] = "ROBOTS_DISALLOWED"
        return out

    lock = _lock_for(host)
    with lock:
        time.sleep(_SETTINGS["delay"])
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA}, method="GET")
            with urllib.request.urlopen(req, timeout=TIMEOUT, context=_ssl_ctx) as resp:
                out["status"] = resp.status
                html = resp.read(MAX_BYTES).decode("utf-8", "replace")
                out["finalUrl"] = resp.geturl()
        except urllib.error.HTTPError as e:
            out["status"] = e.code
            out["verdict"] = f"HTTP_{e.code}"
            return out
        except Exception as e:
            out["verdict"] = "FETCH_FAILED"
            out["error"] = type(e).__name__
            return out

    result = classify(html)
    out["pageCaptcha"] = result["pageCaptcha"]
    out["emailFormCount"] = result["emailFormCount"]
    out["emailForms"] = result["emailForms"][:4]
    out["spaMarkers"] = result["spaMarkers"]
    out["verdict"] = result["verdict"]
    out["bytes"] = len(html)
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    ap.add_argument("--only", type=str, default="", help="comma-separated domains")
    ap.add_argument(
        "--delay",
        type=float,
        default=PER_HOST_DELAY,
        help="seconds to wait before each request to a host; raise it when re-probing 429s",
    )
    ap.add_argument("--concurrency", type=int, default=CONCURRENCY)
    args = ap.parse_args()

    # Politeness knobs live in a dict so the worker reads them without `global`.
    _SETTINGS["delay"] = args.delay

    seed = json.loads(SEED.read_text())
    rows = seed if isinstance(seed, list) else list(seed.values())
    if args.only:
        want = {d.strip() for d in args.only.split(",") if d.strip()}
        rows = [r for r in rows if r["domain"] in want]
    if args.limit:
        rows = rows[: args.limit]

    started = time.time()
    results: list[dict] = []
    with ThreadPoolExecutor(max_workers=args.concurrency) as pool:
        for i, res in enumerate(pool.map(probe, rows), 1):
            results.append(res)
            if i % 25 == 0:
                print(f"  {i}/{len(rows)} ({time.time() - started:.0f}s)", flush=True)

    doc = {
        "measuredAt": datetime.now(timezone.utc).isoformat(),
        "probeVersion": PROBE_VERSION,
        "userAgent": UA,
        "method": (
            "One GET per signup_url. robots.txt honoured per host; one request per host "
            "behind a lock with a fixed delay. Nothing submitted."
        ),
        "caveats": [
            "A GET cannot observe honeypots, CSRF binding or server-side validation, "
            "so FORM_OK_* is 'a form exists we could POST', never 'a POST succeeds'.",
            "Redirects were followed, which is more permissive than the product.",
            "CAPTCHA mode is inferred from markup. 'score_or_invisible' means no user "
            "interaction is rendered; it does NOT prove the server ignores the token.",
            "Measured from a laptop IP. Some 403s are WAF geo/ASN rules that a datacentre "
            "IP would not see, and vice versa.",
        ],
        "rows": results,
    }
    args.out.write_text(json.dumps(doc, indent=2) + "\n")

    counts: dict[str, int] = {}
    for r in results:
        counts[r["verdict"]] = counts.get(r["verdict"], 0) + 1
    print(f"\nwrote {args.out} ({len(results)} rows, {time.time() - started:.0f}s)")
    for k, v in sorted(counts.items(), key=lambda kv: -kv[1]):
        print(f"  {k:28s} {v:4d}  {100 * v / len(results):5.1f}%")


if __name__ == "__main__":
    main()
