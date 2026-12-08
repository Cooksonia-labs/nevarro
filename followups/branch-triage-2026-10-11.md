# Branch triage — 2026-10-11

> **Status: Open** — 6 branches survive because they carry work that is **not** on
> `origin/main`. Each needs a decision: finish it, or drop it deliberately.

217 remote branches went to 15. 186 were deleted because they had a merged PR;
16 more after checking their content against `origin/main`. What follows is the
other 6, plus the receipts, because "there was a branch for that" is otherwise
unrecoverable once the branch is gone.

## Backups of record

Two bundles, both `git bundle verify`d, both with a **proven restore** to an exact
SHA — not merely created:

| File                                                 | Refs | Covers                                        |
| ---------------------------------------------------- | ---- | --------------------------------------------- |
| `~/repos/flimsi-backup-2026-10-11.bundle`            | 228  | every former remote tip + local-only branches |
| `~/repos/flimsi-backup-2026-10-11-local-tips.bundle` | 218  | every local branch tip                        |

The second one is not redundant. **31 local branches sat at a different SHA than
their remote tip**, and 11 of those were not contained in the first bundle at
all — three with genuinely unshipped commits. Backing up the remote tips alone
would have looked complete and lost them. (`git push --delete` also removes the
local tracking ref, so after the deletes there was nothing left to diff against
except the bundle itself.)

Restore shape:

```bash
git init -q /tmp/t
git -C /tmp/t fetch ~/repos/flimsi-backup-2026-10-11.bundle \
  "refs/remotes/origin/${b}:refs/heads/restored"     # braces matter — see below
git -C /tmp/t rev-parse restored                      # must equal the original SHA
```

Brace `${b}`. Unbraced, zsh reads the `:r` of `:refs/heads/...` as its
remove-extension modifier and silently mangles the refspec into
`...tokenefs/heads/restored`; the fetch then fails with "couldn't find remote
ref" and it reads like the bundle is bad. Same family as the `"$sha:apps/…"`
trap in `followups/www-redirect-404.md`.

## The 6 branches kept, and what is actually on them

| Branch                                  | Unshipped | Why it survived                                                                                                                                                                                                                                                                                                                                                                                  |
| --------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `feat/one-click-subscribe`              | 15 files  | A **universal form solver** plus its corpus tooling — `apps/api/scripts/{run,diff,report}-solver-*.mjs`, `make-solver-split.mjs`, `audit-located-sample.mjs`, and a frozen dev/holdout split at `apps/api/prisma/data/solver-split-2026-09-02.json`. None of it is on main. The largest single body of unmerged work in the repo.                                                                |
| `phase-8/14-stack-sender-and-ses-token` | 5 files   | `apps/api/tests/logger-redaction.test.ts` + a `senderId`-must-match-the-item's-domain check. `utils/redact.ts` **did** ship, so the redaction capability exists — the test that pins it did not, and the senderId binding is unconfirmed on main.                                                                                                                                                |
| `phase-8/13-search-session-revocation`  | 4 files   | `services/search/app/revocation.py` — the **search service** honouring the password-reset revocation watermark. `apps/api/tests/session-revocation.test.ts` is on main, so the API half shipped and the Python half did not. Different layer, not a duplicate.                                                                                                                                   |
| `phase-8/12-ssrf-and-svg-passthrough`   | 3 files   | The SSRF half **shipped** as `apps/api/src/utils/net-guard.js` (10 call sites) — the branch's `image-guard.js` filename is just a rename, which is why a filename check alone said "unshipped". What does **not** appear on main is the SVG-specific fix: `routes/proxy-image.js` gates on `content-type` starting with `image/` and sets `nosniff`, and `image/svg+xml` passes that. See below. |
| `feat/search-health-flags`              | 1 commit  | Adds `signup_live`, `logo_sweep_enabled`, `live_search_enabled`, `semantic_enabled` to the search service's `/health`. Main's `/health` is _richer_ than the branch proposed in every other respect (`index_self_check`, `lexicon_store`, `query_ai`, the learning funnel) but reports **none of these four**. All four exist as settings and change behaviour silently.                         |
| `phase-2/04-onboarding`                 | 1 file    | `apps/web/src/lib/onboarding.ts`. Onboarding was rebuilt discovery-first since; this is most likely superseded, but it was not confirmed, so it was not deleted. Lowest-value of the six.                                                                                                                                                                                                        |

Plus `main` and the 8 `backup/*` branches, which are kept by standing rule.

### The one that looks like a live security gap

`phase-8/12`'s SVG concern reads as **still open on main**. `proxy/image` accepts
any `content-type: image/*`, and `image/svg+xml` satisfies that. `nosniff` stops
MIME sniffing; it does not stop a browser executing script inside an SVG that is
served, from our own origin, with its honest SVG content type. Worth confirming
against the live route before closing — the branch's commit message is
explicitly _"stop /proxy/image re-serving an SVG from our own origin"_, which is
not the same claim as "block non-images".

## Three local-only branches also kept

Not on any remote, and `git cherry` says their commits are not upstream:
`docs/service-state-spine-followup` (3), `feat/handoff-says-why` (2),
`fix/assisted-handoff-notices-when-it-lands` (3). Restores proven from the
local-tips bundle.

## Method, so the next sweep is cheaper

- **Classify by GitHub PR state, not `git branch --merged`.** 645 of 658 PRs were
  squash-merged, which makes commit-level containment meaningless.
- **`git ls-remote` is ground truth**; `git branch -r` is a cache.
- **`git cherry` saying `+` is not proof of unshipped work** — it cannot match a
  squash. Resolve it by content: pick a file the branch adds or a string it
  introduces and look for _that_ on `origin/main`.
- **A file-existence check misses a rename.** `image-guard.js` → `net-guard.js`
  made a shipped guard look absent. Grep for the symbol, not the path.
- **`grep -l` finds doc comments.** `wt/remove-apple` looked unshipped because
  `apple` matched `SocialAuthButtons.tsx` — in a comment that says the Apple
  button _was removed on 2026-08-16_. Read the hit.
- **A worktree sweep must distinguish "clean" from "git failed".** Four worktrees
  under `/private/tmp` had broken gitdirs, so `git -C` errored, the empty output
  read as clean, and they were nearly swept as safe. They held 0 modifications,
  but that was luck, not the check working.

## Deleted this round, for the record

16 branches whose content was confirmed on main or whose PR was deliberately
closed: `ci-liveness-probe`, `feat/interpreter-counters`,
`phase-8/17-remove-logo-wave-clean`, `wt/typecheck-tests`, `feat/forgot-password`,
`feat/gemini-provider`, `feat/newsletter-pagerank`,
`phase-4/01-brand-visual-language`, `phase-4/19-pricing-and-fixes`,
`fix/gemini-key-shape-must-not-block-boot`, `wt/remove-apple`, `wt/pr433`,
`wt/pr434`, `fix/email-worker-vitest4`, `feat/referral-section-cleanup`,
`fix/unsubscribe-truth`.

Two worth naming. `fix/gemini-key-shape-must-not-block-boot` was closed unmerged,
and its intent shipped anyway — `apps/api/src/config.ts` now carries the removed
shape check as a comment explaining that the live key was genuine and the guard
was what broke boot (incident #642). `fix/email-worker-vitest4` is on main by
version: `services/email-worker/package.json` pins
`@cloudflare/vitest-pool-workers ^0.22.0` and `vitest ^4.1.0`, which is exactly
what the branch migrated to.
