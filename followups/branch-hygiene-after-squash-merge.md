# Branch hygiene: three rules, each learned from a separate incident

**Status: Standing rule, 2026-09-06; third rule added 2026-09-13.** The first two
failures happened in a single afternoon on the discovery-search work. The third
happened a week later, on a branch left behind by exactly the churn the first two
describe — in a repo where `main` moves several times an hour because of parallel
sessions.

## Rule 1 — commit or stash before any branch switch

`git checkout -` and `git checkout <branch> -- .` **restore tracked files from the
target branch and discard uncommitted changes in them.** There is no prompt and no
warning when the change is a modification rather than an untracked file.

**What happened.** The fix for the live-blend trigger bug — the one G3 spent a live
production investigation to find — was written, tested (600 green), and left
uncommitted while I created a branch for it. The branch juggling included a
`git checkout - -- .`, which reverted `app/main.py` and `tests/test_interpret.py`
to the previous branch's committed state. By the time I copied the files aside to
"protect" them, they had already been overwritten: the copies contained zero
matches for `catalog_hits`.

Recoverable only because the change was small and still in the session transcript.
A morning's work would have been gone.

**The rule:** the working tree is clean before `git checkout`, `git switch`, or
`git rebase` — no exceptions, including "I'm only moving one branch over."

```bash
git status --short          # must print nothing
# otherwise:
git commit -m "wip: <what>" # preferred — a wip commit is free and amendable
git stash push -m "<what>"  # if the change genuinely should not become a commit
```

A wip commit is strictly better than a stash here: it is visible in `git log`,
survives further branch switches, and can be amended or squashed later. A stash is
invisible the moment you stop thinking about it, and this repo already carries
fifteen of them from previous sessions.

## Rule 2 — after a squash merge, re-branch from `origin/main`; never rebase the stale branch

A squash merge lands the **content** of a branch on `main` as one new commit. The
original commits are **not** ancestors of `main`. Rebasing that branch afterwards
tries to replay commits whose content is already upstream, which produces conflicts
against your own merged code, and a diff that reads as though you are reverting
whatever else landed meanwhile.

**What happened.** After PR #535 was squash-merged, I branched a follow-up fix off
the old branch and opened PR #536. Its first diff was:

```
19 files changed, 242 insertions(+), 1354 deletions(-)
apps/web/tests/EntityResults.test.tsx            191 --------
followups/ask-discover-catalog.md                 64 --------
followups/one-click-subscribe-production-evidence.md  121 --------
```

None of those deletions were mine. The branch was based on an older `main`, so
files that had landed since read as removals. **Merging it would have reverted
three other sessions' work.** Rebasing to fix it then hit conflict markers against
my own already-merged `interpret_anthropic.py`.

**The rule:** after any squash merge, start the follow-up from `origin/main` and
cherry-pick, rather than continuing on or rebasing the merged branch.

```bash
git fetch origin
git checkout -B <new-branch> origin/main
git cherry-pick <sha-of-the-new-work-only>
git diff origin/main..HEAD --stat   # MUST be only your files
```

## Rule 3 — measure the gap before reading the tree as evidence

**A checkout that is far enough behind stops being a stale copy and becomes a
different system.** Reading a file from it and reporting what you found is then a
confident wrong answer, not a cautious one.

Concretely, 2026-09-13: a question arrived about `newsletter_issues.deliveredToUserId`.
The branch in the working tree was **201 commits behind `origin/main`**. That column
is not in its `schema.prisma` — it arrives in migration
`20260830220000_add_delivered_to_user_id`, which is upstream of the branch point. So
the honest-looking answer available locally was "there is no such column", produced by
reading the right file in the wrong tree. The premise being questioned was real; the
checkout was not.

The measurement is one command, and it belongs **before** the first file read, not
after a surprising result:

```sh
git rev-list --left-right --count origin/main...HEAD   # → "201  6"  (behind / ahead)
```

Two corollaries that cost real work here:

- **A negative deserves more suspicion than a positive.** "I searched and found
  nothing" is exactly what looking in the wrong tree produces. Before reporting a
  thing absent, confirm the tree you searched is the one that runs.
- **Subagents inherit the same stale tree** and return it as a cited, confident
  report. Measure the gap before dispatching, not after reading the findings.

**What the rebuild found.** Applying rules 1–2 to that branch: backup pushed to the
remote first, then a fresh branch off `origin/main` and `git cherry -v origin/main
<branch>` rather than a 201-commit rebase. Two of six commits were already upstream by
patch-id; the other four had been superseded by longer versions of the same files on
`main` (`docs/OPEN-ITEMS.md` 338 lines vs 270, `README.md` 1051 vs 829). Applying the
README commit would have **deleted 222 lines** of newer work — the same shape as the
1354-deletion incident in rule 2, arriving by a different route. The branch carried
nothing; it was left in place, not deleted.

`git cherry -v origin/main <branch>` is the tool for this. `-` means already upstream
by patch-id, `+` means not — and for the `+` rows, compare file lengths against `main`
before assuming yours is the version worth keeping.

## The check that catches all three

`git diff origin/main..HEAD --stat` before opening any PR, and
`git rev-list --left-right --count origin/main...HEAD` before trusting anything you
read out of the tree. Two commands; between them they would have caught the second
and third failures outright.

Read it for **deletions you did not make**. A large deletion count against a moving
`main` almost never means you deleted something — it means your base is stale. This
is the same trap as
[`diff-against-a-moved-main`](../.claude/projects/-Users-me/memory/feedback_diff_against_a_moved_main_reads_as_your_deletions.md),
seen from the PR side rather than the review side.

## Why this repo is unusually exposed

`main` here advances several times an hour from concurrent sessions. During one
afternoon it moved under an in-flight PR **four times** (#528, #529, #533, #538),
each time invalidating the up-to-date requirement in branch protection. The
mitigation that worked was a watch loop that re-fetches, rebases when `main` has
moved, and merges only once every check is green — rather than noticing manually
and re-running the rebase by hand each time.
