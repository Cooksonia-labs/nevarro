# `TrySearch` live-leg test flakes under the full web suite

**Status: Open — observed 2026-08-21, 2026-09-07 and again 2026-09-19. Now three
different tests in the file, so it is the file that is flaky, not that one
assertion.**

**2026-09-19 recurrence** (on `feat/ask-news-grounding`, which touches nothing in
this file's path): `an empty list from a failed live leg is not "no matches"`
failed once in a full `pnpm --filter @nevarro/web test` run — 1183 passed, 1
failed — and passed **3/3 running the file alone**. Same signature as before,
including the `act(...)` warning and `Window's open() method` noise. Third
sighting, third time it does not reproduce in isolation.

`apps/web/tests/TrySearch.test.tsx > TrySearch > an empty list from a healthy
live leg IS "no matches"` failed once during a full
`pnpm --filter @nevarro/web test` run (768 passed, 1 failed).

It did **not** reproduce:

- 3/3 passes running `tests/TrySearch.test.tsx` alone on the same branch
- clean pass on an unmodified `origin/main` tree (14/14)

The branch it failed on (`fix/issue-event-unsubscribe-honest`) touches only
`apps/api/src/services/issues-service.ts` and its test, neither of which the web
suite loads — so the change is not a plausible cause.

## Recurrence, 2026-09-07 (`fix/thin-feed-body-hydration`)

Two consecutive full `pnpm --filter @nevarro/web test` runs on the same tree
failed **different tests in this same file**:

- run 1 — `in French > a FR chip fills the input with its label but queries the
English catalog term` (`expected '' to be 'climate'`)
- run 2 — `subscribe stashes the intent and routes to signup` **and**
  `an empty list from a healthy live leg IS "no matches"`

`tests/TrySearch.test.tsx` alone: 14/14, twice. The branch touches article
hydration and `IssueListItem.bodyState`; this file imports neither, and the run
that failed took 215s with `environment 617.44s`, i.e. heavy contention.

That the _set_ of failing tests moves between runs is the useful new fact. A
single flaky assertion would repeat; a moving set points at the file's five
`setTimeout`-based debounce waits being too tight for a loaded machine, rather
than at anything specific to the live leg. Whoever picks this up should suspect
the fixed sleeps first — `await new Promise((r) => setTimeout(r, 300))` racing a
300ms debounce has no margin at all — and reach for `waitFor`/fake timers.

## Why it is worth chasing

The assertion is specifically about telling **"the live leg returned nothing"**
apart from **"the live leg did not answer"** — the same distinction
`live_search`'s `LiveStatus` exists to preserve, and one the codebase has
already been burned by (see `absence-is-not-evidence.md`). A test that
intermittently reports the wrong side of it is a bad one to have flapping,
because a real regression here would look exactly like this flake.

## Where to start

- Suspect cross-test state: the live-leg status is a module-level concern and
  the suite runs files in parallel workers. Check for a shared mock/cache that
  survives between files.
- Re-run with `--no-file-parallelism` to see if the flake disappears; if it
  does, the leak is between files rather than within one.
- Capture the actual failure output next time — the run above only recorded the
  test name, not the diff, which is why the mechanism is still unknown.

## Not blocking

CI passed on the PR that observed it. Treat a second sighting as confirmation
rather than re-deriving it from scratch.
