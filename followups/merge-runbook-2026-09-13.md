# Merge runbook — the 32 PRs stuck behind dead CI

> **Status: Blocked, waiting on billing.** Written 2026-09-13. Every PR below is
> green locally and unmergeable because CI returns `startup_failure` in **0
> seconds** on every run — a lapsed GitHub plan, not a code problem. Branch
> protection needs those checks, so nothing merges until billing is restored.
>
> **Read this before merging anything.** The order matters, one PR is stacked, and
> two things must happen _after_ the merges in a specific sequence.

## First: confirm CI is actually alive

```bash
gh run list --limit 5
```

A run that completes in **0s with `startup_failure`** means the plan is still
lapsed. A real run takes minutes. Do not start merging until you see a genuine
pass — a `startup_failure` also leaves branch protection reporting _no_ checks,
which can make a PR look mergeable when nothing has been verified.

Then re-run one PR's checks and confirm the required set appears: `Lint + format
check`, `Typecheck`, `API tests`, `Web tests`, `E2E (Playwright)`, `A11y`,
`Search service tests (Python)`, and the four `Docker image (...)` contexts.

## The order: ascending PR number

I computed the file overlaps across all 32 PRs. **Every ordering constraint runs
low-number → high-number, so merging in ascending PR order satisfies all of them.**
That is luck, not design, so do not reorder casually. The constraints, if you need
to deviate:

| Must merge first | Then        | Because they share                           |
| ---------------- | ----------- | -------------------------------------------- |
| #584             | #605        | `lib/page-meta.ts`                           |
| #586             | #587        | `Landing.tsx`, `marketing.test.tsx`          |
| #586             | #597        | `lib/public-meta.ts`                         |
| #589             | #593        | `PublicChrome.tsx`                           |
| #589             | #600        | `pages/Signup.tsx`                           |
| #590             | #618        | `CLAUDE.md`                                  |
| #593             | #610 → #611 | `pages/compare/comparisons.ts`               |
| #595             | #596        | `tests/catalog.test.ts`                      |
| #596             | #598        | `packages/catalog/src/editorial.ts`          |
| #596             | #608        | `packages/catalog/src/index.ts`              |
| #600             | #612 → #614 | `prisma/schema.prisma`                       |
| #605             | #618        | `apps/web/Caddyfile`                         |
| #607             | #608        | 3 files, and #608 is **stacked** — see below |

### The one that will bite: #608 is stacked on #607

`#608`'s base is **`feat/collection-selection-method`**, not `main`.

**Squash-merging a stacked chain bottom-up is how children get squashed into their
parent** — the child PR reports "merged", and `main` never receives it. After #607
merges:

1. Check #608's base. GitHub usually retargets to `main` automatically; **verify it
   did**: `gh pr view 608 --json baseRefName`.
2. If it did not, retarget it: `gh pr edit 608 --base main`.
3. Rebase #608 onto the new `main` and confirm the diff is only the `reviewedAt` /
   expiry work — `git diff origin/main...feat/collection-review-expiry` should not
   re-contain #607's `method` field.

### `followups/README.md` conflicts on 8 PRs

#599, #600, #601, #602, #609, #610, #613, #616 each add a row to the same table.
Every one after the first will conflict. **The resolution is always "keep both
rows"** — never take one side wholesale, or you silently drop a followup index
entry. Cheap, tedious, and the only real work in most of these merges.

## Branch protection needs each PR up to date

`main` is protected with `strict` (must be up to date). With 32 PRs that means a
rebase per merge. Fastest path:

```bash
gh pr merge <N> --squash --auto --delete-branch=false
```

`--auto` merges when checks pass, so you can queue them. **Do not pass
`--delete-branch`** — branch cleanup is the maintainer's call alone.

If a rebase produces conflicts beyond the README table, stop and read the diff
rather than resolving mechanically; several of these PRs correct _each other's_
claims, and taking the wrong side reinstates a wrong number.

## After the merges — two sequences that must not be reversed

### 1. `www` → apex (#618)

`www.nevarroapp.com` currently returns a raw Railway 404. #618 adds the Caddy 301.
**Deploy it first, and only then attach the domain:**

```bash
# 1. confirm the redirect is LIVE in the deployed Caddyfile — not just merged
curl -sI https://nevarroapp.com/ | head -1        # deploy landed?

# 2. only now
railway domain www.nevarroapp.com --service web

# 3. verify
curl -sI https://www.nevarroapp.com/pricing        # expect 301 → https://nevarroapp.com/pricing
bash scripts/verify-live.sh                        # expect 15 passed, 0 failed
```

**Attaching the domain before the redirect deploys turns the 404 into `www`
serving the app** — two live origins, split cookies, duplicated content.
`verify-live.sh` §6 fails a 200 on `www` deliberately. That is worse than the bug.

### 2. Search Console

`nevarroapp.com` already carries
`google-site-verification=hW0wBj-pFmj9P5PJXre2XDB0m1iHsaMfNvCb4miAmLs` in DNS, so
**adding a property likely needs no DNS change** — just add it in the console under
the Google account that owns the domain. (The MX is `smtp.google.com`, so that
token may be Workspace rather than Search Console; either way the domain is
verified.) Until a property exists, every search metric in
`followups/seo-weekly-2026-09-13.md` stays `unavailable`.

## Known gaps in what was merged — do not assume these are done

- ~~**#614 ships no HTTP routes.**~~ **Fixed 2026-09-13.** `POST /publisher-claims`
  and `POST /publisher-claims/check` are now registered, rate limited at 10/hour/IP,
  and classified in `route-auth-tiers.test.ts` as `SELF_LIMITED_ROUTES`. 23 tests.
  **What is still missing is the UI and the challenge-email send** — a publisher can
  complete a DNS claim over the API today, but there is no page that walks them
  through it and the `EMAIL` method returns the token in the response rather than
  posting it to the address. Do not advertise the email method until that is wired.
- **#602 documents PostHog, it does not fix it — and it is not fixable here.**
  Re-investigated 2026-09-13 with Playwright: the SDK is fully loaded, every init
  guard passes, `is_capturing()` is true, remote config is healthy, and `capture()`
  emits **no debug line at all** and queues nothing. It reproduces on a bare HTML
  page with the official CDN snippet — no CSP, no SPA, no pre-rendering — so
  nothing in this repo causes it. Ingestion itself works: a direct
  `POST https://us.i.posthog.com/i/v0/e/` with this token returns `200 {"status":"Ok"}`.
  This is a PostHog support question; the reproduction is on the PR.
- **#616 is a draft that must not be sent** until the claim _UI_ exists — the API is
  reachable now, but the note links a publisher to a page, and there is no page.
- **R2's self-serve editor does not exist.** Corrections still go through the
  existing unauthenticated human form, which is the correct behaviour for removal
  and unchanged.

## After everything is merged and deployed

```bash
bash scripts/verify-live.sh          # 15 checks; expect 15 passed
```

Then re-run the weekly numbers, because most of them were measured against a
frozen build:

```bash
pnpm --filter @nevarro/api seo-numbers -- --previous followups/seo-weekly-2026-09-13.md
```

Expect the sitemap count to rise from 116 (it is 136 in the merged build) and the
directory search to start working — production currently serves a build predating
it, so `/newsletters?q=` has no search input at all. That is the single most
visible thing these merges fix.
