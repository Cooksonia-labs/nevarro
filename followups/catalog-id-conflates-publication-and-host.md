# The catalog id conflates publication identity with hostname

**Status: Open** — recorded 2026-09-01 during the signup-reachability measurement.
Not fixed: the fix is a real id migration, not a data edit.

## What is wrong

`Newsletter.id` is `self.domain` (`services/search/app/catalog.py`), and `domain`
is also the display hostname, the DNS lookup key, the BM25 label token
(`domain.split(".")[0]`), and — until PR #448 — the host the subscribe endpoint
was built on. One field, five jobs.

That collapses the moment two publications share a hostname, so four rows carry a
URL **path** in the domain field to keep their ids distinct:

| row           | `domain`                        |
| ------------- | ------------------------------- |
| TLDR AI       | `tldr.tech/ai`                  |
| TLDR Web Dev  | `tldr.tech/webdev`              |
| The Overflow  | `stackoverflow.blog/newsletter` |
| TLDR (parent) | `tldr.tech`                     |

## Why it costs something

- **`detect_provider_by_domain` cannot see them.** A suffix match against
  `tldr.tech/ai` never matches `substack.com` or anything else, so these rows can
  only ever be `custom`. Same for any future platform-suffix rule.
- **DNS-based detection cannot see them either** — `dig tldr.tech/ai` is not a
  query. The CNAME evidence that resolved 7 other rows is unavailable here.
- **TLDR is a top-ten publication by subscribers.** This is not a tail case.
- The signup endpoint used to be built from this field. PR #448 stopped that
  (`endpoint_host` prefers the verified `signup_url` host), so the immediate
  hazard is closed — but the field is still wrong, and the next thing to reach
  for `domain` as "the host" will hit it again.

## Why it was not fixed here

Normalising to a bare hostname collides TLDR AI and TLDR Web Dev onto one id.
`domain` is the id, so that is not a rename — it is a merge, and the rows would
silently become one publication.

## What the fix is

Split the field:

- a **`slug`** (or ULID) as the id — stable, unique, not derived from the host;
- **`domain`** as a bare hostname, non-unique, used for display, DNS and
  provider detection;
- **`signup_url`** as today.

Then `detect_provider_by_domain` and the CNAME rule apply to all four rows, and
two publications on one host stop being a modelling problem.

## Safe-resume sequence

1. Add `slug` to the seed rows (derive from the current `domain`, path included,
   so existing ids survive the transition unchanged).
2. Point `Newsletter.id` at `slug`; leave `domain` as-is for one release.
3. Rewrite the four `domain` values to bare hostnames — only after step 2, or the
   ids move.
4. Re-run provider detection; expect the three `tldr.tech` / `stackoverflow.blog`
   rows to resolve for the first time.

Callers that assume the id is a hostname:
`app/entity_backfill.py:30` (`id=n.domain`), `app/entity_live.py:39,101`,
`app/main.py:138,433` (live-discovery dedupe by domain),
`app/live_discovery.py` (`_by_domain`, `normalize_domain`).
