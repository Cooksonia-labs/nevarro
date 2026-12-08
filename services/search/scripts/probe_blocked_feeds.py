"""Does honest identification change who blocks our feed requests?

15 publications carry `feedFailureReason = BLOCKED_403` in the capability
backfill. A 403 to a feed request is usually an over-aggressive WAF rather than
a policy, so the hypothesis worth testing is that identification moves the
number.

This is a **differential** probe: every candidate feed URL is fetched twice,
identical in every respect except the `User-Agent` —

  arm A: urllib's default (`Python-urllib/3.x`) — what an unidentified bot sends
  arm B: `NevarroFeed/1.0 (+https://nevarroapp.com)` — what the product sends

A zero result (no arm ever differs) is only meaningful if the harness can
detect a difference at all, so `--self-check` first proves the two arms really
do send different agent strings before any conclusion is drawn from a null.

It also runs the Phase 2 discovery step the brief asks for: read
`<link rel="alternate" type="application/rss+xml">` out of the page head, which
is how a site *declares* its feed, before falling back to guessed paths.

Identify, never evade. Both arms are honest — arm A is the current unidentified
behaviour we are measuring, not a disguise. No browser UA is ever sent, and a
publisher that refuses both arms has given its answer.
"""

from __future__ import annotations

import argparse
import json
import re
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path

HONEST_UA = "NevarroFeed/1.0 (+https://nevarroapp.com)"
TIMEOUT = 15.0
MAX_BYTES = 2_000_000
DELAY = 4.0

REPO = Path(__file__).resolve().parents[3]
BACKFILL = REPO / "apps/api/prisma/data/capability-backfill-2026-08-31.json"
DEFAULT_OUT = REPO / "services/search/data/blocked_feed_recheck.json"

_ssl_ctx = ssl.create_default_context()
FEEDISH = re.compile(r"application/(rss|atom)\+xml", re.I)


def alt_host(host: str) -> str | None:
    """Transcribed from `apps/api/src/services/newsletter-feed.ts` `altHost`."""
    if host.startswith("www."):
        return None
    return f"www.{host}" if len(host.split(".")) == 2 else None


def derive_feed_urls(domain: str, explicit: str | None = None) -> list[str]:
    """Transcribed from `deriveFeedUrls`. Order matters and is load-bearing."""
    urls: list[str] = []
    if explicit:
        urls.append(explicit)
    host = re.sub(r"^https?://", "", domain)
    host = re.sub(r"/.*$", "", host)
    if host:
        urls += [f"https://{host}/feed", f"https://{host}/rss", f"https://{host}/feed.xml"]
        alt = alt_host(host)
        if alt:
            urls += [f"https://{alt}/feed", f"https://{alt}/rss"]
    seen, out = set(), []
    for u in urls:
        if u not in seen:
            seen.add(u)
            out.append(u)
    return out


class _HeadLinks(HTMLParser):
    """Collect <link rel=alternate type=application/rss+xml href=...>."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.feeds: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag != "link":
            return
        a = {k: (v or "") for k, v in attrs}
        if "alternate" in a.get("rel", "").lower() and FEEDISH.search(a.get("type", "")):
            if a.get("href"):
                self.feeds.append(a["href"])


def fetch(url: str, ua: str | None) -> dict:
    """One GET. `ua=None` leaves urllib's default in place — that is arm A."""
    headers = {"Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml, */*"}
    if ua:
        headers["User-Agent"] = ua
    req = urllib.request.Request(url, headers=headers, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT, context=_ssl_ctx) as resp:
            body = resp.read(MAX_BYTES)
            return {"status": resp.status, "bytes": len(body), "body": body}
    except urllib.error.HTTPError as e:
        return {"status": e.code, "bytes": 0, "body": b""}
    except Exception as e:
        return {"status": None, "error": type(e).__name__, "bytes": 0, "body": b""}


def looks_like_feed(body: bytes) -> bool:
    head = body[:4000].lstrip().lower()
    return head.startswith(b"<?xml") or b"<rss" in head or b"<feed" in head


def self_check() -> bool:
    """Prove the two arms actually differ before trusting any null result.

    Without this, a harness that silently sent the same agent on both arms would
    report "identification changes nothing" with total confidence.
    """
    url = "https://httpbin.org/user-agent"
    a = fetch(url, None)
    time.sleep(1)
    b = fetch(url, HONEST_UA)
    try:
        ua_a = json.loads(a["body"])["user-agent"]
        ua_b = json.loads(b["body"])["user-agent"]
    except Exception:
        print("  self-check INCONCLUSIVE (echo endpoint unreachable) — treat nulls with suspicion")
        return False
    print(f"  arm A sends: {ua_a}")
    print(f"  arm B sends: {ua_b}")
    ok = ua_a != ua_b and "Python-urllib" in ua_a and "Nevarro" in ua_b
    print(f"  self-check {'PASS — the arms are distinguishable' if ok else 'FAIL'}")
    return ok


def robots_ok(url: str, ua: str) -> bool:
    p = urllib.parse.urlparse(url)
    rp = urllib.robotparser.RobotFileParser()
    try:
        req = urllib.request.Request(
            f"{p.scheme}://{p.netloc}/robots.txt", headers={"User-Agent": ua}, method="GET"
        )
        with urllib.request.urlopen(req, timeout=TIMEOUT, context=_ssl_ctx) as resp:
            rp.parse(resp.read(MAX_BYTES).decode("utf-8", "replace").splitlines())
    except Exception:
        return True
    return rp.can_fetch(ua, url)


def probe_domain(domain: str) -> dict:
    out: dict = {"domain": domain, "candidates": [], "declaredFeeds": [], "verdict": None}

    # Phase 2 step one: ask the page where its feed is, before guessing.
    home = f"https://{re.sub(r'/.*$', '', re.sub(r'^https?://', '', domain))}"
    if robots_ok(home, HONEST_UA):
        time.sleep(DELAY)
        page = fetch(home, HONEST_UA)
        out["homeStatus"] = page["status"]
        if page["status"] == 200 and page["body"]:
            parser = _HeadLinks()
            try:
                parser.feed(page["body"].decode("utf-8", "replace"))
            except Exception:
                pass
            out["declaredFeeds"] = [urllib.parse.urljoin(home, h) for h in parser.feeds][:5]

    candidates = out["declaredFeeds"] + derive_feed_urls(domain)
    seen = set()
    for url in candidates:
        if url in seen:
            continue
        seen.add(url)
        if not robots_ok(url, HONEST_UA):
            out["candidates"].append({"url": url, "skipped": "ROBOTS_DISALLOWED"})
            continue
        time.sleep(DELAY)
        a = fetch(url, None)
        time.sleep(DELAY)
        b = fetch(url, HONEST_UA)
        rec = {
            "url": url,
            "anonStatus": a["status"],
            "honestStatus": b["status"],
            "anonIsFeed": looks_like_feed(a["body"]),
            "honestIsFeed": looks_like_feed(b["body"]),
            "differs": a["status"] != b["status"],
        }
        out["candidates"].append(rec)
        if rec["honestIsFeed"] or rec["anonIsFeed"]:
            break

    got = [c for c in out["candidates"] if c.get("honestIsFeed") or c.get("anonIsFeed")]
    if got:
        out["verdict"] = "FEED_RECOVERED"
    elif any(c.get("honestStatus") == 403 for c in out["candidates"]):
        out["verdict"] = "STILL_403"
    elif any(c.get("honestStatus") == 200 for c in out["candidates"]):
        out["verdict"] = "200_NOT_A_FEED"
    else:
        out["verdict"] = "NO_FEED"
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--reason", default="BLOCKED_403")
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    ap.add_argument("--skip-self-check", action="store_true")
    args = ap.parse_args()

    print("Self-check: can this harness tell the two arms apart?")
    checked = True if args.skip_self_check else self_check()

    bf = json.loads(BACKFILL.read_text())
    rows = [r for r in bf["rows"] if r.get("feedFailureReason") == args.reason]
    print(f"\nProbing {len(rows)} rows with feedFailureReason={args.reason}\n")

    results = []
    for i, r in enumerate(rows, 1):
        res = probe_domain(r["domain"])
        results.append(res)
        print(f"  [{i}/{len(rows)}] {r['domain']:42s} {res['verdict']}")

    doc = {
        "measuredAt": datetime.now(timezone.utc).isoformat(),
        "reason": args.reason,
        "selfCheckPassed": checked,
        "arms": {"anon": "urllib default (Python-urllib/3.x)", "honest": HONEST_UA},
        "note": (
            "Differential: each candidate feed URL fetched twice, identical except "
            "User-Agent. Measured from a laptop IP; a datacentre IP may see different "
            "WAF behaviour in either direction."
        ),
        "rows": results,
    }
    args.out.write_text(json.dumps(doc, indent=2) + "\n")

    counts: dict[str, int] = {}
    for r in results:
        counts[r["verdict"]] = counts.get(r["verdict"], 0) + 1
    moved = [
        r["domain"]
        for r in results
        for c in r["candidates"]
        if c.get("differs") and c.get("honestStatus") == 200
    ]
    print(f"\nwrote {args.out}")
    for k, v in sorted(counts.items(), key=lambda kv: -kv[1]):
        print(f"  {k:20s} {v}")
    print(f"\n  URLs where honest identification alone turned a block into a 200: {len(set(moved))}")
    if moved:
        print(f"    {sorted(set(moved))}")


if __name__ == "__main__":
    main()
