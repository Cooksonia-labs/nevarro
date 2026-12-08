# A failed Dependabot run blocks the production deploy

**Status: Open — two packages ignored; the structural exposure is not fixed.**

> **Update 2026-09-08, later the same evening.** The first pass fixed only
> `extract-zip` and claimed grouping absorbs `security_update_not_possible`.
> Both halves were wrong. There is a **second** failing Dependabot job — `sharp`
> in `/services/email-worker` — which is `security_update_not_possible`, IS
> grouped, and errors anyway. So the sub-type does not predict the outcome and
> grouping is not a reliable defence; `ignore` is. `sharp` is now ignored too.
>
> Also recorded below: GitHub Actions itself went to `startup_failure` on this
> repo at 2026-09-09T00:44:36Z, so nothing can deploy until that clears either.

## What happened

PR #576 merged to `main` on 2026-09-08 with all 14 required CI checks green.
Production kept serving the previous build. The Railway deployment for that
commit was created and immediately marked `SKIPPED`.

Railway's GitHub integration gates on **check suites**, not on the required
checks configured in branch protection. `f185113e` had four:

| check suite        | conclusion  |
| ------------------ | ----------- |
| CI                 | success     |
| CodeQL             | success     |
| Dependabot Updates | **failure** |
| Dependabot Updates | **failure** |

Neither Dependabot run had anything to do with the merge. They fire on a
`dynamic` event when the advisory database updates, and they happened to land on
that commit. The previous merge (#573, `1281ff2d`) deployed normally **only
because no Dependabot run fired on it** — its commit has exactly two check
suites, both CI.

So: an unrelated, scheduled job can silently stop `main` reaching production,
and nothing about the PR looks wrong when it does. `gh pr checks` is green.
Branch protection is satisfied. The only visible symptom is that the site does
not change.

## Why the run failed

```
| extract-zip | security_update_not_found | {"dependency-name": "extract-zip",
                                             "dependency-version": "2.0.1"} |
Error: The updater encountered one or more errors.
```

Two advisories — `GHSA-7pqw-9j4j-h8q3` and `GHSA-jmr9-qjv8-65gv`, both symlink
path traversal on extract — cover `<= 2.0.1` with `firstPatchedVersion: NONE`.
`2.0.1` is the newest version npm has; the package is unmaintained. There is no
version to move to.

`.github/dependabot.yml` already documents this class of breakage and solved it
on 2026-09-02 by grouping, which is how the js-yaml / deepmerge-ts / ip-address
/ tmp failures were fixed. **That defence is weaker than the file claimed.**
Both npm jobs error today:

| job                      | package       | error                          | grouped? | result      |
| ------------------------ | ------------- | ------------------------------ | -------- | ----------- |
| `/`                      | `extract-zip` | `security_update_not_found`    | yes      | **errored** |
| `/services/email-worker` | `sharp`       | `security_update_not_possible` | yes      | **errored** |

The same `/` run logged `security_update_not_possible` for `@vitest/mocker` and
`js-yaml` **without** erroring, so the sub-type alone does not predict it. That
asymmetry is not explained here because it is not understood. What is
established by measurement: a grouped job can and does fail, and `ignore` is the
only lever that reliably stops it.

`pnpm.overrides` cannot help either, for the same reason Dependabot cannot:
there is no non-vulnerable version to pin to.

## What was done

`ignore: [{dependency-name: 'extract-zip'}]` on the `/` entry. Reachability was
checked, not assumed:

- `pnpm why extract-zip --prod` matches **nothing**.
- It is dev-only: `@lhci/cli` → `lighthouse` → `puppeteer-core` →
  `@puppeteer/browsers` → `extract-zip`, where it unzips a Chrome build
  downloaded from Google by puppeteer.
- No Dockerfile references `lhci` or `lighthouse`, so it is in no shipped image.
- The archive it extracts is not attacker-controlled.

If extract-zip ever ships a fix, delete the ignore.

## GitHub Actions went down separately, and it is also blocking

Merging the `extract-zip` fix (#579) produced **three** `startup_failure` runs
at the identical second — a `push` run, a `pull_request` run and CodeQL, across
two workflows and three event types:

```
09-09T00:44:36  push          startup_failure  f3644a12  (CI)
09-09T00:44:36  pull_request  startup_failure  c4f6e599
09-09T00:44:36  dynamic       startup_failure  f3644a12  CodeQL
09-08T23:35:49  pull_request  success          c4f6e599  CI    <- 69 minutes earlier
```

`ci.yml` is unchanged between those commits (`git diff f185113e f3644a12 --
.github/` touches `dependabot.yml` only) and parses cleanly with its 9 jobs. All
workflows report `state: active`. The runs have `path: BuildFailed`, an empty
`name`, and **zero check runs** — no job was ever created.

This is account-side. It is a _different_ signature from the billing block this
repo has hit before (which produced jobs that instant-failed in 2–3s with an
annotation); here no jobs exist at all, and `gh run rerun` refuses with "This
workflow run cannot be retried". The org billing endpoint now needs `admin:org`
to read, so it could not be confirmed from here.

Until it clears, nothing merges and nothing deploys.

## What is still open

1. **The structural problem is untouched.** The next unfixable advisory in any
   ecosystem does this again, and the failure mode is silent. Options, none
   taken yet:
   - Configure Railway to wait on the `CI` check suite specifically rather than
     on all of them. Preferred if Railway supports it.
   - A scheduled job that compares the deployed commit against `origin/main` and
     alerts on divergence. Catches every cause, not just this one.
   - Accept it and check `railway deployment list` after each merge. This is
     what happened here, by accident, after the fact.

2. **`dependabot.yml` is not in the web service's `watchPatterns`**
   (`apps/web/**`, `packages/**`, `apps/*/package.json`, `package.json`,
   `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `tsconfig.base.json`,
   `.dockerignore`). So merging _this_ fix does not itself trigger a web deploy.
   A stuck commit still needs
   `railway redeploy --service web --environment production --from-source -y`.

## Recurrence 2026-10-09 — and the one-field diagnosis this doc was missing

It happened again, to the PR written to fix it. **#633 (`2ee3e440`) — the commit that
refreshes the stale overrides — was itself marked `SKIPPED` on `api`, `web` and `worker`.**
`main`'s own CI run was `completed/success`, all 13 jobs green; one
`GitHub Actions: completed/failure` suite stood beside it, the `npm_and_yarn in /.`
Dependabot Updates run (`37917402883`). That was enough.

**Railway records the reason, and nothing above said so.** Every diagnosis in this file
before today was inferred by correlating timestamps against check suites. It is a field:

```bash
railway deployment list --service api --environment production --json \
  | tr -d '\000-\037' \
  | jq -r '.[:3][] | "\(.status)  \(.meta.commitHash[0:8])  \(.meta.skippedReason // "-")"'
```

Two distinct values, and telling them apart is the whole question:

| `skippedReason`               | Meaning                                                           |
| ----------------------------- | ----------------------------------------------------------------- |
| `No changes to watched files` | Routine `watchPatterns` filtering. **Not a problem.**             |
| `CI check suite failed`       | **This bug.** The commit will never deploy without a manual push. |

On `2ee3e440`: `api`/`web`/`worker` read `CI check suite failed`; `search`/`crawl` read
`No changes to watched files` (correct — #633 touches nothing under `services/search/**`).
Reading only `SKIPPED` makes those two look identical, which is how this stayed a guess for
a month. Check the field before concluding anything, and before reaching for a redeploy.

**How it cleared.** Not by intervention: #635 merged at `75922628` an hour later, that commit
carried **no** failed suite, and all four services deployed normally — carrying #633's content
with it. So the failure is per-commit and self-healing on the next clean merge. The cost is a
silent, unbounded delay, not permanent breakage.

**Severity is worth stating plainly**, because this doc has previously implied worse: the
entire `1e5e8175..2ee3e440` gap was `vitest`/`@vitest/coverage-v8` devDeps (dev-only, in no
shipped image) plus patch-level `js-yaml` and `undici` overrides. No user-facing change was
held back. The danger is a _future_ feature commit landing in this trap unnoticed.

**Still the preferred fix**, now with the exact mutation: narrow the gate to the `CI` suite via
`deploymentTriggerUpdate(id, {checkSuites})` on `DeploymentTriggerUpdateInput`. This needs an
**account API token** — the CLI's OAuth token returns `Not Authorized` for mutations, and
`railway domain`/`railway variable` writes are additionally blocked by the Claude Code
permission classifier. That token is the blocker; everything else here is diagnosable read-only.

## Safe resume

Nothing to resume — the fix is a config change. To verify it worked, wait for
the next Dependabot run on `main` and confirm the check suite concludes
`success` rather than `failure`:

```bash
gh api repos/Cooksonia-labs/nevarro/commits/main/check-suites \
  -q '.check_suites[] | "\(.app.name): \(.status)/\(.conclusion // "-")"'
```
