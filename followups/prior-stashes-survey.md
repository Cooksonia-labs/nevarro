# Prior-session stashes — triage needed

> **Status: Triage open.** Eight `git stash` entries from earlier
> Claude sessions were inventoried during the 2026-05-23 session but
> not acted on. Most look superseded; some may carry useful WIP.
> User should decide what to drop.

## Inventory (run `git stash list` to refresh)

| Stash       | Branch (when stashed)        | Subject (Claude-supplied)                                        | Best guess                                                                                                                                                                                     |
| ----------- | ---------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `stash@{0}` | `phase-2/10-email-templates` | `phase-2/10 email-templates WIP (preserve before mobile-parity)` | Pre-pause snapshot of the email-templates DigestEmail move. Probably reclaim on 2.2.10 resume.                                                                                                 |
| `stash@{1}` | `phase-2/06-issue-detail`    | `wip: protect before digest branch`                              | Touches `apps/api/tests/helpers/test-server.ts`, `apps/api/tests/issues.test.ts`, `apps/web/src/index.css`. Likely superseded — current `phase-2/06-issue-detail` already has the issue tests. |
| `stash@{2}` | `phase-2/08-stats-dashboard` | `auto-stash: stats-dashboard WIP + my untracked issues route`    | Auto-saved during a branch switch. Likely superseded by what landed on `phase-2/08-stats-dashboard`.                                                                                           |
| `stash@{3}` | `phase-2/08-stats-dashboard` | `auto-stash: stats-dashboard WIP (claude switching to 06)`       | Same — superseded.                                                                                                                                                                             |
| `stash@{4}` | `phase-2/08-stats-dashboard` | `wip: stats dashboard schema (auto-stashed by claude)`           | Same — superseded.                                                                                                                                                                             |
| `stash@{5}` | `phase-2/08-stats-dashboard` | `wip: stats dashboard schema (auto-stashed by claude)`           | 23 lines on `apps/api/prisma/schema.prisma`. Verify against the current stats schema before dropping.                                                                                          |
| `stash@{6}` | `phase-2/06-issue-detail`    | `wip: phase-2/06 issue-service before switching to stats`        | Two lines in `apps/api/src/services/issues-service.ts`. Likely superseded by commits on `phase-2/06`.                                                                                          |
| `stash@{7}` | `phase-2/06-issue-detail`    | `wip: phase-2/06 issue detail type before switching to stats`    | Five lines in `apps/api/src/schemas/issues.ts`. Likely superseded.                                                                                                                             |

## Suggested triage

1. **Keep `stash@{0}`** — needed for the 2.2.10 resume.
2. **Diff and drop `stash@{2}` and `stash@{3}`** — both labelled as
   transient auto-stashes from branch switching.
3. **Spot-check `stash@{1}`, `{5}`, `{6}`, `{7}`** against the current
   tip of their branches. If the diffs are already present (or
   superseded by newer commits), `git stash drop` them.
4. **Cap stash count.** Anything older than two weeks that the user
   doesn't recognise is almost certainly safe to drop, but **only the
   user should run `git stash drop`** — this folder is for Claude to
   surface, not to clean up.

## How to inspect safely

```bash
# Just the file list:
git stash show stash@{N}

# Full patch:
git stash show -p stash@{N}

# Apply without removing:
git stash apply stash@{N}
```
