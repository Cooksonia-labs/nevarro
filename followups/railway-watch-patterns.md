# Railway watch patterns — per-service build scoping

**Status: Applied 2026-08-20 for `api` / `worker` / `web`. Open for `search` / `crawl`.**

## Why

Every service had `watchPatterns: []`, which means "rebuild on any change". PR #382 touched
only `apps/web` and rebuilt **all three** services — three images, and briefly double every
Prisma connection pool, for a commit two of them could not possibly be affected by.

## What is set now

Derived from the `COPY` lines in each Dockerfile — a service's build inputs are exactly what
its Dockerfile copies, plus the Dockerfile itself and `.dockerignore` (which shapes the
context).

`api` and `worker` are **identical** — both build from `apps/api` (and `Dockerfile.worker`
lives at `apps/api/Dockerfile.worker`):

```json
[
  "apps/api/**",
  "packages/**",
  "apps/*/package.json",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "tsconfig.base.json",
  ".dockerignore"
]
```

`web` swaps the app directory:

```json
[
  "apps/web/**",
  "packages/**",
  "apps/*/package.json",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "tsconfig.base.json",
  ".dockerignore"
]
```

`apps/api/**` and `apps/web/**` already sweep in each service's `railway.json`, its
Dockerfile, the Caddyfile and `public/`, so those need no separate entries.

### Four things that are easy to get wrong

1. **The packages glob belongs on all three services.** `web` does `COPY packages packages`
   too. Omit it and a `@nevarro/ui` change never reaches the web bundle, while the service
   still reports SUCCESS on a stale image.
2. **`apps/mobile` and `apps/extension` package.jsons are inputs to all three**, even though
   neither is containerised, because `pnpm install --frozen-lockfile` validates the whole
   workspace graph. This already caused an incident — #372 fixed `.dockerignore` excluding
   `apps/extension` and breaking the install.
3. **`.dockerignore` is a build input for every service** and lives at the repo root.
4. **Over-inclusion is the correct bias.** A wrong pattern fails _silently_: the merge goes
   green, no build runs, the service keeps serving an older image, and nothing reports it.
   An extra build is cheap; a change that never deploys is not.

## Open — wave 2

**`search` and `crawl` do not exist yet. When they are created they will inherit
`watchPatterns: []` and rebuild on every commit — including docs-only ones.** Set them at
creation time:

```json
["services/search/**", ".dockerignore"]
```

`services/search` builds from **its own directory** as context, not the repo root, so it
does _not_ need the root workspace files or `packages/**` — unlike the three Node services.
`crawl` runs the same image and takes the same patterns.

## Consequence for the deploy model

A docs-only or scripts-only commit now deploys **nothing**. `docs/DEPLOY-STATE.md` was
written when every merge rebuilt everything, so "deploy the tip of `main`" implied "the tip
is what is running". That inference is retired — read the running image from
`railway deployment list --json` per service. Amended in that file.

Escape hatch: `railway redeploy --service <svc> --from-source --yes` forces a deploy of the
current tip regardless of patterns.

## Verification

Patterns must be proven to **fire**, not only to skip — a pattern matching nothing looks
identical to a correctly-skipped build. **All four cases passed, 2026-08-20.**

| #   | Merge      | Commit touches                  | Pattern exercised     | Result                                                      |
| --- | ---------- | ------------------------------- | --------------------- | ----------------------------------------------------------- |
| 0   | `be698743` | `docs/` + `followups/`          | _none_                | ✅ all three `SKIPPED`                                      |
| 1   | `e47209c9` | `apps/web` only                 | `apps/web/**`         | ✅ `web` SUCCESS; `api` + `worker` `SKIPPED`                |
| 2   | `8f09b167` | `packages/` only                | `packages/**`         | ✅ all three SUCCESS                                        |
| 3   | `c1fd4c26` | `apps/mobile/package.json` only | `apps/*/package.json` | ✅ all three SUCCESS — the mid-path wildcard **does** match |

Case 3 exists because cases 0–2 never exercise `apps/*/package.json`: every file they touch
is already covered by `apps/web/**` or `packages/**`. Had it failed, the fix was four
explicit paths (`apps/api/package.json`, `apps/web/package.json`, `apps/mobile/package.json`,
`apps/extension/package.json`).

Cases 1 and 2 are the meaningful pair: the **same two services** (`api`, `worker`) skipped on
one merge and rebuilt on the other. Neither observation alone proves anything.

Wait-for-CI was visible throughout — each triggered deployment sat in `WAITING` for ~7
minutes (the length of `main`'s check suite) before moving to `BUILDING`. Skips resolve in
about a minute, so Railway evaluates watch patterns **before** gating on CI.

### Two verification traps — both produce confidently wrong answers

1. **`railway deployment list --json` intermittently emits invalid JSON.** A multi-line
   commit message is embedded with raw newlines inside a JSON string; `jq` aborts with
   `Invalid string: control characters from U+0000 through U+001F must be escaped`. A watcher
   then prints empty status, which reads exactly like "no deployment happened" — the failure
   this whole exercise exists to avoid. It is **intermittent**, depending on which commit
   message sits at position `[0]`, so a watcher can go blind mid-run. Guard with
   `| tr -d '\000-\037' |` **and** an explicit `jq -e .` parse check that reports loudly:

   ```bash
   railway deployment list --service "$S" --json 2>/dev/null | tr -d '\000-\037' > "$f"
   jq -e . "$f" >/dev/null || echo "UNPARSEABLE — blind, not idle"
   ```

2. **GraphQL's `deployments` connection omits `SKIPPED` records; the CLI includes them.**
   Querying `project.services…deployments(first:3)` during case 1 returned nothing new for
   `api`/`worker` — indistinguishable from a trigger that never fired. For skip verification
   the CLI is the only trustworthy read.

Corollary for the criterion itself: **compare status, not deployment identity.** Railway mints
a new deployment record even when it skips, so "a new ID appeared" is not evidence of a
rebuild. `SKIPPED` = correctly skipped; `WAITING → BUILDING → SUCCESS` = genuinely rebuilt;
**no record at all** = suspicious, not a clean skip.

## Related

Wait-for-CI (`checkSuites`) was enabled on all three triggers in the same session, so deploys
now gate on the check suite rather than starting ~2s after merge. Both settings are written
through the GraphQL API with an **account API token** — the CLI's OAuth token returns
`Not Authorized` for mutations, and `railway environment edit --service-config` is a silent
no-op on CLI 5.41.3. `watchPatterns` is on `ServiceInstanceUpdateInput`; `checkSuites` is on
`DeploymentTriggerUpdateInput` via `deploymentTriggerUpdate(id, input)`.

Two dormant services (`nevarro`, `adaptable-growth`) also carry armed triggers on
`main` with `checkSuites=false`. They have zero instances and zero deployments, so the
triggers have never fired — but they would if either were ever given an instance.
