# Absence is not evidence — five tools that reported "nothing" when the answer was "I couldn't see"

**Status: Open — standing guidance, not a task. Read before trusting any negative result.**

Five separate tools in one week returned a result that read exactly like a real
finding when it was not one — four of them empty, and one that reported success
over a subset nobody had stated. In each case the honest answer was **"this query could not see"**,
and in each case a confident "no" was one step from being written down as fact.
One of them nearly was.

They are collected here because the individual fixes are unrelated and the
**pattern** is the reusable part.

> **Sibling:** [`a-double-must-be-able-to-fail.md`](a-double-must-be-able-to-fail.md)
> covers the dual — a _passing test_ read as knowledge when the double could
> never have failed. That one is more expensive: an empty result at least looks
> like an unknown, whereas a green bar looks like a fact.

Rediscovering any of these a sixth time is the failure mode this file exists to
prevent.

---

## The five

### 1. `railway deployment list --json` emits invalid JSON

A multi-line commit message is embedded with raw newlines inside a JSON string.
`jq` aborts with `Invalid string: control characters from U+0000 through U+001F
must be escaped`; a watcher then prints empty status, which reads exactly like
"no deployment happened".

**It is intermittent** — it depends on which commit message sits at position
`[0]`, so a watcher can go blind mid-run.

```bash
railway deployment list --service "$S" --json 2>/dev/null | tr -d '\000-\037' > "$f"
jq -e . "$f" >/dev/null || echo "UNPARSEABLE — blind, not idle"
```

Full detail in [`railway-watch-patterns.md`](railway-watch-patterns.md).

### 2. GraphQL omits `SKIPPED` deployments; the CLI includes them

Querying `project.services…deployments(first:3)` during a watch-pattern test
returned nothing new for `api`/`worker` — indistinguishable from a trigger that
never fired. For skip verification the CLI is the only trustworthy read.

Corollary: **compare status, not deployment identity.** Railway mints a new
deployment record even when it skips, so "a new ID appeared" is not evidence of a
rebuild. `SKIPPED` = correctly skipped; `WAITING → BUILDING → SUCCESS` = genuinely
rebuilt; **no record at all** = suspicious, not clean.

### 3. The search service's logger filters the success lines

`logging.basicConfig` is called only in `app/crawl/run.py`, never in the FastAPI
app. The root logger therefore sits at `WARNING`, so
`logger.info("logo sweep armed every %sh", …)` and `logger.info("logo sweep
complete %s", …)` **can never appear** — regardless of whether the sweep is
running. Only failures are visible.

A runbook step that says "check the logs for `logo sweep armed`" is unfalsifiable:
it fails identically whether the feature is off, broken, or working perfectly.
Verify the sweep by its **effect** (rows in `search_newsletter_logo`, or a
previously-404ing domain now resolving through `/logo`) — and account for the
api's 1-hour in-process negative cache before reading that as a negative either.

### 4. A ref that does not exist returns empty for every query

While auditing `feat/gemini-provider`, every check ran against
`origin/feat/gemini-provider`. That ref **does not exist** — the branch is
local-only. `git grep`, `git show` and `git cat-file` all returned nothing, and
"0 `STRIPE_*` variables on the branch" was about to be written into
`docs/OPEN-ITEMS.md` as a finding.

Re-run against the correct local ref: **eight** `STRIPE_*` variables across six
files, plus a whole billing subsystem.

The tell was a contradiction — an unrelated command in the same batch printed
`fatal: Not a valid object name`. Without that line the empty greps would have
looked like clean results.

```bash
git rev-parse --verify "$REF" >/dev/null 2>&1 || { echo "NO SUCH REF: $REF"; exit 1; }
```

---

### 5. `lint-staged` reports success over a subset

`lint-staged` formats **staged files only** — that is its entire design. The hole
opens when a file is edited _outside_ the staging you're about to commit:
resolving a rebase conflict edits `followups/README.md`, `git add` marks it
resolved, and if the commit that follows stages a _different_ file, prettier never
sees the resolved one.

It happened here: rows re-inserted during a conflict resolution were not
column-padded, the pre-commit hook ran and reported success over the file it was
given, and `pnpm format:check` failed on a file the hook had never looked at. CI's
format gate would have caught it — a full cycle later.

This one is subtler than 1–4 because **the tool did not report nothing; it
reported success.** The scope of that success was a subset nobody stated. Same
family: a result that describes the query, read as though it describes the world.

The guard is to run the repo-wide gate rather than trusting the hook:

```bash
pnpm format:check   # not just what lint-staged touched
```

Worth pairing with the standing note that CI runs `prettier --check .` over the
whole repo, so a locally-green hook is not evidence of a green format job.

## The shape

All five are the same bug in different clothing:

> A tool reported a result that described **the query**, and it was read as
> describing **the world**. "Nothing matched", "the query could not run", and
> "this succeeded over the subset I was handed" are different answers, and the
> tool rendered them identically.

Four of them (1–4) are the empty-result form; #5 is the same mistake wearing a
green tick instead. What makes all of them dangerous is that the reassuring
reading is usually the available one —
no Stripe variables, no failed deploys, no errors in the log. It confirms what you
hoped, so it gets less scrutiny than a surprising result would.

### The rule

**Before believing a negative, prove the query could have returned a positive.**

In practice, one of:

- **Assert the target exists** before querying it — `git rev-parse --verify`,
  a `test -e`, an explicit "does this ref/table/service exist" step.
- **Run a positive control.** Query something you know is there. If the control
  also comes back empty, the query is broken, not the world. (This is how the
  `.deploy-secrets.env` check was made trustworthy: `JWT_SECRET` was hashed
  alongside it as a known-matching control.)
- **Make the failure loud.** Parse-check the output and print
  `UNPARSEABLE — blind, not idle` rather than letting an empty variable stand in
  for a real answer.
- **Prefer effects over logs.** A log line proves something was logged. Absence of
  one proves nothing unless you have separately established that the line would be
  emitted, at that level, on that logger, in that process.

### A near-miss variant worth naming

One more was caught in the act during the same session, close enough to the
others to be worth naming but distinct enough not to be numbered with them: a
watcher polled
`.[0]` of each service's deployment list and declared "all settled" — but `[0]`
was a newer **SKIPPED** record for a _different_ commit, while the deployment
actually being waited on sat `QUEUED` underneath. Nothing was absent; the wrong
row was read.

Same lesson, one level up: **assert you are looking at the row you think you are.**
Key the query on the thing you care about (the commit hash), not on position.

---

## Where this came from

Instances 1 and 2 were found while verifying Railway watch patterns
(`railway-watch-patterns.md`). Instance 3 while measuring the logo sweep after
deploying the search service. Instance 4 during the `docs/OPEN-ITEMS.md` audit,
2026-08-20. Instance 5 while rebasing the branch that carries this very file,
2026-08-21 — the hook reported success on the commit that added instance 4. The
near-miss variant while waiting on the deploys for #388.
