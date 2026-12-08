# Runbook: Branch protection on `main`

> **Already enabled** (2026-06-14, after the repo moved to the Cooksonia-labs org).
> This documents the current rule set and how to change it — it is no longer a
> "set this up" guide.

`main` on `Cooksonia-labs/nevarro` refuses a merge until **eleven** required status
checks pass **and** the branch is up to date (`strict`).

Read the live rule rather than trusting this file:

```bash
gh api repos/Cooksonia-labs/nevarro/branches/main/protection \
  --jq '.required_status_checks | {strict, contexts}'
```

## The eleven required contexts

Each string must match a job `name:` in `.github/workflows/ci.yml` **verbatim** —
GitHub matches on the rendered name, not the job id.

| Context                                  | `ci.yml` job      |
| ---------------------------------------- | ----------------- |
| `Lint + format check`                    | `lint`            |
| `Typecheck`                              | `typecheck`       |
| `API tests`                              | `test-api`        |
| `Web tests`                              | `test-web`        |
| `E2E (Playwright)`                       | `e2e`             |
| `A11y (axe + Lighthouse, public routes)` | `a11y-web`        |
| `Search service tests (Python)`          | `test-search`     |
| `Docker image (api)`                     | `docker` (matrix) |
| `Docker image (worker)`                  | `docker` (matrix) |
| `Docker image (web)`                     | `docker` (matrix) |
| `Docker image (search)`                  | `docker` (matrix) |

**A twelfth job exists and is deliberately not required:**
`Email worker tests (Cloudflare)` (`test-email-worker`). It runs on every PR, so
a red worker job is visible but cannot block a merge. Count jobs in `ci.yml` and
you get twelve; the rule has eleven. That gap is intentional — don't "fix" it by
removing the job.

### Why the Docker jobs carry an explicit `name:`

`docker` is a matrix job with `name: Docker image (${{ matrix.name }})`. Without
that explicit name, GitHub generates a context string containing the Dockerfile
path — which changes whenever a path does, silently dropping a required check
and reopening the merge gate. The four Docker contexts were added 2026-08-15,
after it turned out nothing had ever built a container image and two of the four
were in fact broken.

## Changing the rule set

The UI works, but the API is the reliable path — it replaces the whole
`required_status_checks` block, so send the full list every time:

```bash
gh api -X PUT repos/Cooksonia-labs/nevarro/branches/main/protection --input body.json
```

Beyond status checks, the rule also has: require a PR before merging, require
linear history (the repo squash-merges, one PR per step), and require
conversation resolution. "Include administrators" is deliberately off.

## Triggers to revisit

- **Adding a twelfth required check** (a security scan, or promoting the email
  worker job): add it to `ci.yml`, land it on `main` so GitHub registers the
  name, then add the context. A name GitHub has never seen cannot be required.
- **Renaming a job in `ci.yml`:** the old context lingers in the rule and will
  never report again, so every PR blocks on a check that no longer runs. Remove
  the old name and add the new one in the same change.
- **Migrating to GitHub rulesets** (the successor to branch protection) once the
  feature is stable for our org tier.

## Practical effect

You cannot merge until the checks are green **and** the branch is rebased on the
latest `main`. Land one PR before starting the next, and
`git fetch && git rebase origin/main` when `main` moves under you.
