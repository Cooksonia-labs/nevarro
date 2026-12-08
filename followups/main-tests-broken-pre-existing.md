# Pre-existing test failures on `main`

**Status:** Open — discovered 2026-05-24, surfaces once PR #9 (lockfile fix) merges.

## What it is

`pnpm test` on stock `origin/main` (commit `57a2a91`, before PR #9) has **19 failing
API tests** in `apps/api/tests/stats.test.ts` (and likely related suites).
Representative failure:

> `POST /subscriptions > rejects when senderId is missing`
> `AssertionError: expected 404 to be 400`

A `404` instead of `400` means the route under test simply does not exist on
this branch — i.e., the tests were added in a PR whose implementation was not
merged alongside them (or vice versa), and nobody caught it because **every CI
job on PRs #5 and #6 died at `pnpm install --frozen-lockfile`** with
`ERR_PNPM_LOCKFILE_MISSING_DEPENDENCY: react-promise-suspense@0.3.4` — so
tests never actually ran in CI.

## Why this matters now

PR #9 fixes the lockfile. Once it merges, the install step will succeed for
every future PR and **CI will start failing on these pre-existing test
failures**. Anyone opening a PR off main will see a red bar that isn't their
fault and won't know what to do.

## What's done

- Lockfile fix is in PR #9 — install step will now succeed.
- Failures observed locally on `fix/pnpm-lockfile` (which is a clean branch
  off `origin/main` plus the lockfile change only), so the failures are
  attributable to `main`, not to phase-3 work.

## What's not

- The 19 failing tests have not been diagnosed individually. Likely causes:
  - Routes referenced by tests not implemented (e.g. `POST /subscriptions`)
  - Test fixtures depend on schema/columns added by a later, unmerged PR
  - Possible test/code drift from PR #5/#6 merging despite red CI

## Safe resume sequence

1. Wait for PR #9 to merge so the install step works.
2. Branch off the new `main`: `git checkout -b fix/main-test-failures origin/main`.
3. `pnpm install && pnpm db:migrate && pnpm --filter @nevarro/api test` — get
   the full list of failures.
4. For each failing test, decide:
   - Is the **test** wrong (was added speculatively, route never landed)? → delete or skip with TODO.
   - Is the **code** wrong (route was supposed to land in #5/#6 but didn't)? → port it forward from `phase-3/02-recommendations-v2` or wherever it actually lives.
5. Commit per concern (one fix per commit per CLAUDE.md rule #4).
6. Open a `fix/main-test-failures` PR.

## Notes

- This was the reason PR #9 had to be pushed with `--no-verify` (user
  authorized once for that single push) — the pre-push hook runs `pnpm test`
  and these failures would have blocked any lockfile-only PR.
- The phase-3 branch (`phase-3/02-recommendations-v2`) likely contains the
  missing route implementations; cross-reference before deleting tests.
