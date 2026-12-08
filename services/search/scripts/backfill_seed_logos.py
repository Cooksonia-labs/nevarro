"""Fill `logoUrl` into the seed catalog from Substack's publication API.

Why this exists: the API's `/logo` proxy resolves a mark from public favicon
*caches* (Google s2, DuckDuckGo ip3). Measured over the seed catalog, ~18% of
newsletters had no usable mark at all and fell back to an initials chip — and the
worst-covered group by far is Substack-hosted titles, for which both services
routinely 404. Substack itself publishes a 600px logo per publication, so for
those entries the mark exists; nothing was asking for it.

This is a one-shot data pass, not a runtime path: it writes `logoUrl` into
`data/seed_newsletters.json`, which `load_seed_catalog` reads and
`logo_store.record_logos` hands to the API at startup. Re-run it when the seed
catalog grows.

    python services/search/scripts/backfill_seed_logos.py [--all] [--dry-run]

By default only entries with `"provider": "substack"` are looked up (the ones
this source can actually answer). `--all` tries every entry.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.logo_resolve import substack_logo  # noqa: E402

SEED = Path(__file__).resolve().parents[1] / "data" / "seed_newsletters.json"
UA = "Mozilla/5.0 (compatible; NevarroNewsletterSearch/1.0; +https://nevarroapp.com)"
PAUSE_S = 1.0  # be a good citizen; this runs a couple of hundred times at most


def _norm(domain: str) -> str:
    return domain.split("/")[0].lower().removeprefix("www.")


def _fetch_json(url: str):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=25) as resp:
        return json.load(resp)


def lookup(name: str, domain: str) -> str | None:
    """The publication logo for `domain`.

    The matching rule (search by name, confirm by domain) lives in
    `app.logo_resolve.substack_logo` so the sweep and this script can never drift
    apart — this is only the CLI's urllib wiring around it.
    """
    try:
        return substack_logo(name, domain, _fetch_json)
    except Exception as exc:
        print(f"  ! {domain}: {exc}", file=sys.stderr)
        return None


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--all", action="store_true", help="try every entry, not just Substack ones")
    ap.add_argument("--dry-run", action="store_true", help="report without writing")
    args = ap.parse_args()

    entries = json.loads(SEED.read_text(encoding="utf-8"))
    targets = [
        e
        for e in entries
        if not e.get("logoUrl") and (args.all or e.get("provider") == "substack")
    ]
    print(f"{len(entries)} seed entries, {len(targets)} to look up")

    found = 0
    for i, entry in enumerate(targets, 1):
        domain = _norm(entry["domain"])
        logo = lookup(entry["name"], domain)
        if logo:
            entry["logoUrl"] = logo
            found += 1
            print(f"  [{i}/{len(targets)}] {domain} -> {logo[:60]}…")
        else:
            print(f"  [{i}/{len(targets)}] {domain} -> none")
        time.sleep(PAUSE_S)

    print(f"\nresolved {found}/{len(targets)}")
    if args.dry_run:
        print("dry run — nothing written")
        return 0
    if found:
        SEED.write_text(json.dumps(entries, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"wrote {SEED}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
