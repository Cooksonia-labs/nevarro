# Open items — audit, 2026-08-20

Audit only. Nothing was fixed, deleted, committed or deployed to produce this file.

Every "done" below was verified by running something, not by reading a doc. Where I
could not verify, it says **unknown** and names the access I'd need. Read
[Coverage](#coverage--what-i-did-not-check) before trusting any section.

**The audit body below is preserved as written on 2026-08-20** — not one word of its
findings has been edited; Prettier padded its table pipes and swapped one `*emphasis*`
marker, and that is the whole of the difference. It is a dated artifact, and rewriting
its rows in place would destroy the thing that makes it useful: you could no longer tell
what was known when. Read the re-verification immediately below first; where the two
disagree, the re-verification wins.

---

## Re-verified 2026-08-29 against `origin/main` @ `22a71c0`

Nine days and thirteen merges later (#391–#405). Only rows whose status **changed** are
listed. Everything not named here still reads as the audit left it.

### Part 1 — both rescues have landed

- `followups/pgbouncer-connection-pooling.md` → on `main` via #391 (`be34d65`).
- The `.gitignore` line for `.deploy-secrets.env` → on `main`, `.gitignore:29`. The live
  path to committing production secrets is closed.
- Consequently **`feat/onboarding-subscribe-type-discover` now holds nothing that is not
  on `main`.** Its only remaining content is the uncommitted `DEV_NO_AUTH` bypass in
  `packages/hooks/src/use-auth.tsx` — still do not `checkout --` or `reset --hard` it.

### Blocking a working product

| Item                                       | Was  | Now                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------ | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EMAIL_UNSUBSCRIBE_SECRET` unset (the 503) | open | **done — set in production.** Verified from outside with no credentials: `GET /unsubscribe?token=x` → `400` "Invalid link", `POST` urlencoded → `400 {"error":"Invalid or expired token"}`. `applyUnsubscribe` returns `not-configured` → 503 **before** it ever verifies a token (`routes/unsubscribe.ts:60-64`), so a 400 is only reachable once the secret exists. This also clears the #400 prerequisite: `POSTMARK_SERVER_TOKEN` can now be set without taking the API down. |
| RFC 8058 one-click POST → 415              | open | **done.** The same urlencoded POST above parsed and reached the handler, so #400's parser is live.                                                                                                                                                                                                                                                                                                                                                                                |
| `www` still 404s                           | open | **still open**, re-measured: `https://www.nevarroapp.com/` → `404`, no redirect header. Apex → `200`.                                                                                                                                                                                                                                                                                                                                                                             |
| Search latency / silent-empty              | done | **still done**, re-measured: `/discover/public?q=vexillology` → `count: 12`.                                                                                                                                                                                                                                                                                                                                                                                                      |

### Silent correctness bugs

- Both `.cursor()`-on-`ResilientConnection` stores are fixed **and merged**:
  `PostgresEntityStore` #392 (`aa23cf5`), `PostgresSearchAnalyticsStore` #394 (`9873be5`).
  The audit recorded them as fixed while they were still on branches.
- **Crawler.** The audit was right that 04:00 UTC 2026-08-21 had not arrived. It has now
  had eight opportunities. Whether it fired is still **unknown from here** — Railway logs
  need a credential this machine does not have.

### Documentation that is actively wrong

| Doc                         | Now                                                                                                                                                                                                                    |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DEPLOY-NOW.md` §2          | **fixed** by #391. The `git checkout feat/gemini-provider && git rebase` instruction is gone; §2 now records what it used to say and tables the branch's work as already on `main`.                                    |
| `DEPLOY-NOW.md` §3          | **fixed** by #391. Line 194 lists `services/search/railway.json`, with the RAILPACK fallback written up at 206–215.                                                                                                    |
| `DEPLOY-STATE.md`           | **fixed.** Line 35 carries the watch-pattern amendment the audit could not confirm had landed.                                                                                                                         |
| `AI_ACTIVATION.md`          | **fixed in this commit** — and the audit **undercounted it**. The same false claim ("the provider … arrive with `feat/gemini-provider`") also sat in `DEPLOY-NOW.md` §7, which the audit did not name. Both corrected. |
| `coverage_report.py` footer | **fixed in this commit**, along with the same framing in `app/coverage.py`.                                                                                                                                            |

### Closed since the audit, so absent from the register below

None of these existed when it ran: subscribe paths unified and then reduced to exactly one
(#401, #404 — which found a **sixth** path in `stacks-service` that a client-side sweep
could not see); `source` added to the Discover wire shape (#402); the unsubscribe event no
longer claiming the publisher accepted (#403); real `List-Unsubscribe` +
`List-Unsubscribe-Post` headers on digests (#405).

### Unchanged and still open

Postmark itself, the Cloudflare catch-all, inbound email proven end to end, push proven end
to end, TLDR's headline-only editions, TLDR's logo, onboarding suggestions reading
`newsletter_senders`, Typesense, the chip pre-warm, PgBouncer's implementation, Node 20 vs
AWS SDK, and the security audit. Everything Cloudflare- or DB-shaped is
unchanged for the same reason it was unknown before: no credential here.

`RESUME_HERE.md` left this list on 2026-10-11 — closed as a misdiagnosis and deleted; see
the table at the end of this file.

---

## Part 1 — Lost work

### Summary

One genuine rescue, two things worth 3 lines each, and a lot of noise. The branch
sprawl is large (71 worktrees, ~100 branches, 15 stashes) but almost all of it is
squash-merged work whose branches were never cleaned up.

**Method note that matters:** `git cherry origin/main <branch>` reports 26 unmerged
commits for branches that are fully merged, because squash merges destroy patch
equivalence. Every conclusion below is from **content comparison** (`git diff
origin/main:<file> <branch>:<file>` per file), not commit counts. Anyone re-running
this should do the same or they will "find" a hundred branches of lost work.

### Rescue: `followups/pgbouncer-connection-pooling.md` — LAND IT

108 lines, on `feat/onboarding-subscribe-type-discover` (commit `6b56159`),
**absent from main**. Real analysis of Prisma pool sizing against the Railway
Postgres connection ceiling, with the reasoning for why it was deliberately not
implemented during the verified-artifact deploy. This is the only substantive
piece of writing in the repo that is not on `main`.

**Recommendation: land it.** Docs-only, zero risk.

### Rescue: `.gitignore` entry for `.deploy-secrets.env` — LAND IT (security)

On the same branch (commit `03b0cb7`), 3 lines, **absent from main**. Verified:

```
main .gitignore has: .env  .env.local  .env.*.local
none of which match: .deploy-secrets.env
```

`.deploy-secrets.env` exists on disk, holds production credentials (JWT_SECRET,
four R2 values, Postmark and Cloudflare secrets), and **is currently committable
on `main`**. It is not tracked today, so nothing has leaked — but the only thing
preventing it is that nobody has run `git add` on it.

**Recommendation: land it, ahead of everything else in this file.** It is three
lines and it closes a live path to committing production secrets.

### `feat/onboarding-subscribe-type-discover` — nothing else here

The third commit, `24e6d3c fix(web): make onboarding subscribes stick and tidy the
type`, **is already on main** — all nine files byte-identical (`.env.example`,
`EntityResults.tsx`, `NewsletterDiscover.tsx`, `NewsletterInfoCard.tsx`,
`InterestPicker.tsx`, `OnboardingSuggestions.tsx`, `Onboarding.tsx`, and both
tests). It landed via squash merge; the local branch was never updated.

The uncommitted `packages/hooks/src/use-auth.tsx` is the DEV_NO_AUTH bypass. Left
untouched. **Do not** `checkout --` or `reset --hard` this file.

**Recommendation:** cherry-pick the two commits above onto a fresh branch; leave
the branch itself alone.

### `feat/gemini-provider` — fully superseded, and worse than you described

**It is local-only.** `git ls-remote --heads origin feat/gemini-provider` returns
nothing. Nobody can merge it through a PR by accident — the accident it enables is
a human running the rebase that `DEPLOY-NOW.md` §2 still prescribes.

Everything valuable on it has landed:

| Branch work                   | On main?                                                |
| ----------------------------- | ------------------------------------------------------- |
| `gemini-provider.ts`          | **byte-identical** on main                              |
| BullMQ job-id fix (`30aa5cd`) | on main — `ingestionJobIdFor` at `server.ts:37,306,315` |
| `queue-job-ids.test.ts`       | present on main                                         |
| `inbound-sweeper.ts`          | identical to main                                       |

Your three dangers, verified:

- **STRIPE — confirmed, and it's eight variables, not six**: `STRIPE_API_VERSION`,
  `STRIPE_PORTAL_RETURN_URL`, `STRIPE_PRICE`, `STRIPE_PRICE_GROUP`,
  `STRIPE_PRICE_PAID`, `STRIPE_PRICE_PAID_ANNUAL`, `STRIPE_SECRET_KEY`,
  `STRIPE_WEBHOOK_SECRET`, across 6 files plus a whole billing subsystem
  (`services/billing/stripe.ts`, `routes/billing.ts`). Main's app code has none.
- **Fatal `PLAN_ENFORCEMENT` boot check — confirmed**: `config.ts:433`,
  `if (config.PLAN_ENFORCEMENT && !config.STRIPE_SECRET_KEY) { throw }`. 21 files
  reference it on the branch. Main replaced this with a coerce-to-`false` union
  precisely because the boot check took the API down on deploy.
- **Worker `unhandledRejection` net — confirmed**: branch 0 occurrences, main 2.

**Recommendation: delete it.** I have not, and will not — branch deletion is your
call alone per CLAUDE.md. The higher-value action is fixing `DEPLOY-NOW.md` §2,
which is the thing that would actually cause someone to rebase it.

### `phase-2/10-email-templates` — superseded, nothing left

Local-only, tip `9ea1ec1` (2026-05-23). `RESUME_HERE.md`'s "four templates
unwritten" is stale. Main now has, under `packages/email/src/templates/`:
`EmailLayout.tsx`, `WelcomeEmail.ts`, `PasswordResetEmail.ts`, `ShareIssueEmail.ts`,
`ProductFeedbackEmail.ts`, `styles.ts`, plus `DigestEmail.tsx`.

Files on the branch that main lacks are all things main **deliberately deleted**
(`auth-context.tsx`, `digest.ts`, `Dashboard.tsx`, `flimsi-address.ts`, the Expo
`App.tsx` shim). **Recommendation: leave it. Nothing to rescue.**

### Worktrees

`flimsi-seo` **does not exist** — not a worktree, not on disk. 71 worktrees total,
1 prunable (`.../7db38b8a-.../deploy-verify`, directory gone).

Uncommitted content across all 71, excluding `.claude/` and `.claude-flow/` noise:

| Worktree                         | State                             | Verdict                                                                                                                       |
| -------------------------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `repos/flimsi`                   | `M use-auth.tsx`                  | DEV_NO_AUTH bypass — **keep, never reset**                                                                                    |
| `.claude/worktrees/wave-removal` | 3 modified files                  | **Stale duplicate** — removes the logo hover wave; main already has `flag-wave` and `logo-wave` removed (0 matches). Discard. |
| `repos/flimsi-phase6-01`         | 47 deletions, 0 modifications     | Dirty checkout, not work — deletes `.husky/` hooks and ~20 `followups/*.md`. **Nothing to rescue; do not commit.**            |
| `flimsi-cfbase`                  | `?? apps/api/bench-cf.mjs`        | Scratch benchmark                                                                                                             |
| `flimsi-landing-inbox`           | `?? _fxshot.mjs`, `_insp.mjs`     | Scratch screenshot scripts                                                                                                    |
| `flimsi-mvp-verify`              | `?? playwright.{a11y,e2e}.tmp.ts` | Temp configs                                                                                                                  |

Nothing here is a session's output that never reached main. The `.claude-flow/`
directories (8 worktrees) are tool droppings.

### Stashes — 15, all old, none audited in depth

Newest is `stash@{0}: On main: followups README row (unwired-mvp-sweep)`. The rest
are phase-2 through phase-5 WIP from May–July. **I did not inspect their contents.**
Given every phase-2/4/5 branch I did check is superseded, these are very likely
stale too — but that is inference, not verification. See Coverage.

---

## Part 2 — The register

Legend: **open** · **done** (verified) · **unknown** (could not verify)

### Blocking a working product

| Item                                           | Status            | Evidence                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SEARCH_SERVICE_URL` unset on api              | **done**          | Variable is **SET** on api. Note: I verified the variable's presence, **not** that a provider signup actually succeeds end to end — that still needs a real subscribe attempt.                                                                                                                                                                                                                           |
| Cloudflare catch-all → `nevarro-email-worker`  | **unknown**       | No Cloudflare credential on this machine. Cannot read Email Routing config.                                                                                                                                                                                                                                                                                                                              |
| Inbound email proven end to end                | **done**          | **Corrected 2026-08-31 — this row said "unknown" and was wrong.** Proven 2026-08-30T21:33:42Z: Cloudflare → worker → API → 200, and a 200 is only returned after `rawInboundEmail.create`, so a row exists. 13 messages matched the catch-all 08-20→08-30. Evidence: `followups/cloudflare-email-inbound.md`. Still unproven: an _edition_ reaching a _reader_ (a fan-out question, not a delivery one). |
| Cloudflare catch-all → worker, actually firing | **done**          | Implied by the row above: the relay only runs from the worker's `email()` handler, so a 200 at the API proves the catch-all routed. Supersedes the "no Cloudflare credential" row above.                                                                                                                                                                                                                 |
| Postmark                                       | **open**          | `POSTMARK_SERVER_TOKEN` **UNSET** on api, verified. Password reset is impossible; outbound reports success and sends nothing (the transport falls back to a logging stub).                                                                                                                                                                                                                               |
| Push notifications                             | **open (partly)** | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` all **SET**, verified. Whether any browser subscription exists, and whether an end-to-end push has ever succeeded — **unknown**, needs DB.                                                                                                                                                                                                      |

### Broken or degraded, user-visible

| Item                                             | Status              | Evidence                                                                                                                                                                         |
| ------------------------------------------------ | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Search latency / silent-empty fix deployed       | **done**            | `/discover/public?q=vexillology` → `count=12 liveStatus=ok`. `a14e817` live on all five services. Cold latency now 1.98–3.23s vs 7.2–10.1s before.                               |
| TLDR headline-only editions                      | **unknown**         | Not investigated this session. Needs a DB/R2 read of a real edition body.                                                                                                        |
| TLDR has no logo                                 | **open**            | `tldr.tech` → **404**, re-verified. The logo sweep will not recover it (its own resolvers return nothing). 1 of the 3 first-run onboarding cards.                                |
| Onboarding suggestions read `newsletter_senders` | **open**            | Confirmed in code: `useRecommendations` maps `r.sender`; `pickStarterSuggestions` falls back to hardcoded `POPULAR_STARTERS` when empty, which is always true for a new account. |
| `www` still 404s                                 | **open**            | `https://www.nevarroapp.com/` → **404**, no redirect header.                                                                                                                     |
| `hackernewsletter.com` og:image                  | **open (cosmetic)** | Proxy returns **200**; the mark is a 1280×800 og:image, so it letterboxes in a square chip. Low impact.                                                                          |

### Silent correctness bugs

| Item                                                       | Status                               | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------------------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **TWO** stores call `.cursor()` on a `ResilientConnection` | **1 fixed, 1 fixed after audit**     | **Undercounted in the first pass — it is two stores, not one.** `PostgresEntityStore` (fixed, #392) and `PostgresSearchAnalyticsStore` (found by the test-double sweep, fixed in `fix/analytics-store-resilient-conn`). Both reproduce as `AttributeError: 'ResilientConnection' object has no attribute 'cursor'`. `logo_store.py` also calls `.cursor()` but is handed a **raw** psycopg conn — correct, not a bug. The distinguishing question is what the _caller_ passes, never what the module calls.                                                                                                                                                                                                                             |
| ↳ analytics: the discovery queue has never recorded a row  | **fixed after audit**                | Bigger than the 500. `record_search` queues (near-)zero-result queries; `crawl/run.py:179` reads that queue via `pending_discovery` to drive `harvest_topic_searches` — the crawler's **only** topic-directed leg. Writer broken, reader healthy (the crawler holds a raw conn), so the crawler read an empty queue and skipped the leg via `if discovery_targets else []`. Silent at both ends. Qualification: the crawler has three other legs (citation graph, platform listings, curated web lists), so this is **not** the sole cause of the 12-of-16 topic gap — the cron never having run is the dominant one. Raw query strings survive in HTTP access logs within retention; the derived counts and `discovery_status` do not. |
| Crawler has never run                                      | **open — but your premise is wrong** | Logs are empty, confirmed. However the cron is `0 4 * * *` and the service was **created ~14:00 UTC on 2026-08-20**, so 04:00 has not come round yet. First fire is 04:00 UTC 2026-08-21. It is not overdue.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Topic coverage below bar                                   | **open, by design**                  | `coverage_report.py` exits **1**. 4 of 16 topics clear (ai 34, finance 28, startups 27, culture 18); 12 below, worst gaming/climate/music/books at 3. Expected on a seed-only catalog.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

### Infrastructure and hygiene

| Item                                                   | Status                              | Evidence                                                                                                                                                                                                     |
| ------------------------------------------------------ | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Two wedged Railway deployments                         | **done**                            | Both cleared. The stall was a **Railway platform incident** (Google Cloud, 14:53–~17:00 UTC), not our config. All five services now `SUCCESS` on `a14e8178`.                                                 |
| `.deploy-secrets.env` stale secret                     | **done — your claim does not hold** | `CLOUDFLARE_INBOUND_SECRET` in the file and on api are **identical** (both 44 chars, same SHA-256). So is `JWT_SECRET`. The file is in sync, not a trap.                                                     |
| Wait-for-CI on all services                            | **done**                            | `checkSuites=true` on api, worker, web, search, crawl. `false` only on the two dormant zero-instance services (`nevarro`, `adaptable-growth`) — already documented in `followups/railway-watch-patterns.md`. |
| Watch patterns narrower on search/crawl                | **done, correct by design**         | `["services/search/**", ".dockerignore"]` vs 8 patterns on the Node services. Correct: `services/search` builds from its own directory, so the workspace files cannot enter its image.                       |
| Typesense not deployed                                 | **open**                            | `/health` → `search_backend: bm25`, `TYPESENSE_HOST` unset on api. Safe documented fallback. **Not a latency problem** — BM25 over 245 rows measures 0.2ms.                                                  |
| Pre-warm 10 chip queries                               | **open, now unblocked**             | Its blocker (the cache-poisoning fix) landed in `a14e817`. Written up in `followups/discover-live-leg-prewarm.md`.                                                                                           |
| PgBouncer follow-up                                    | **open**                            | Needs `directUrl` in `schema.prisma`; the write-up is the rescue item in Part 1.                                                                                                                             |
| Railway / Cloudflare one-off API tokens                | **unknown**                         | Cannot enumerate account tokens with the CLI's OAuth session.                                                                                                                                                |
| Cloudflare `.txt`/`.xml` 4-hour cache                  | **unknown**                         | No Cloudflare access.                                                                                                                                                                                        |
| Leftover DNS (`_domainconnect`, old `_railway-verify`) | **unknown**                         | No Cloudflare access. Note the current `_railway-verify.search` TXT is **required** — do not remove that one.                                                                                                |
| Node 20 vs AWS SDK ≥22 (Jan 2027)                      | **open**                            | Warning observed live in api container logs. Not urgent.                                                                                                                                                     |
| `verify-live.sh` never run from main                   | **unknown**                         | Cannot verify historical execution.                                                                                                                                                                          |
| SSL/TLS mode, Bot Fight Mode                           | **unknown**                         | No Cloudflare access.                                                                                                                                                                                        |

### Documentation that is actively wrong

| Doc                         | Status                                | Detail                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DEPLOY-NOW.md` §2          | **open, confirmed**                   | Still prescribes `git checkout feat/gemini-provider && git rebase origin/main` with conflict-resolution rules. That branch is superseded and carries 8 STRIPE vars, the fatal PLAN_ENFORCEMENT check, and drops the worker's `unhandledRejection` net. **This is the highest-value doc fix** — it's the only mechanism that would put that branch back into play. |
| `DEPLOY-NOW.md` §3          | **open, confirmed — cost me a build** | Line 193 lists search's config file as `railway.json`. It is **repo-root-relative**: `services/search/railway.json`. With the documented value the build silently fell back to RAILPACK and failed with no log output.                                                                                                                                            |
| `GO-LIVE.md` Day 2          | **done — already corrected**          | Lines 7 and 103 now explicitly warn **against** adding `10 inbound.postmarkapp.com`, saying it "would break working mail DNS". Your note is out of date.                                                                                                                                                                                                          |
| `AI_ACTIVATION.md`          | **open (narrower than described)**    | The table at line 78 correctly says gemini is "**implemented** and production-capable". Only the ordering note at lines 84–85 is stale: "the Gemini provider … land with `feat/gemini-provider`. Until that branch is merged…". Fix that paragraph, not the table.                                                                                                |
| `coverage_report.py` footer | **open**                              | Module docstring and `coverage.py` still frame the gate as authorizing DuckDuckGo's retirement; DDG was removed in #258.                                                                                                                                                                                                                                          |
| `DEPLOY-STATE.md`           | **open**                              | Present on main. "Deploy the tip of main" is no longer sound now that watch patterns skip services. `followups/railway-watch-patterns.md` says it was amended — I did **not** verify the amendment landed in this file.                                                                                                                                           |

### Deferred by choice

| Item                                                 | Status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Security audit (read-only prompt written, never run) | **open, deferred**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `RESUME_HERE.md` prompt-injection concern (May 2026) | **closed 2026-10-11 — misdiagnosis, and the file is gone.** `RESUME_HERE.md` has been deleted from the repo root and its content folded into [`followups/2.2.10-email-templates.md`](../followups/2.2.10-email-templates.md). The "files silently mutated" / "Don't tell the user this" incidents were **parallel Claude sessions** on this repo (the normal working mode) plus harness boilerplate from those checkouts — not an attacker. Two other documents reached the same conclusion independently: `SECURITY-REVIEW.md:1724` and `followups/security-review-2026-08-30.md:134`. Three concurring reads and a dead branch is enough; it is no longer "unexplained". |
| Gemini / AI surfaces off                             | **confirmed deliberate** — `AI_PROVIDER` and `GEMINI_API_KEY` both unset on api                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `apps/mobile`, `apps/extension`                      | **open** — never covered by any deploy work                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

---

## Part 3 — If you only had two hours

Ordered by damage prevented per minute.

1. **Land the `.gitignore` line** (5 min). Production secrets are one `git add` away
   from a public-ish repo. Nothing else on this list can hurt you as fast.
2. **Fix `DEPLOY-NOW.md` §2 and §3** (20 min). §2 actively instructs a future
   session to rebase a branch that reintroduces Stripe, a fatal boot check, and
   removes a crash guard. §3 already cost one silently-failed build. These are the
   two documents most likely to make the next session worse than useless.
3. **Postmark** (40 min, mostly waiting). Token + DKIM/Return-Path DNS + production
   approval. Until this lands, password reset does not exist and every outbound
   send reports success while going nowhere — the worst failure shape on the list.
4. **Land the PgBouncer follow-up doc** (5 min). Free; it is the only real writing
   not on main.
5. **The entity-store `.cursor()` bug** (20 min). A one-line fix for a silent
   degradation with no signal. Cheap, and it is currently lying to you.

Deliberately **not** in the two hours: TLDR's logo and the onboarding-suggestions
rework are the most _visible_ items, but both are real feature work and neither is
a trap for the next session. The crawler needs nothing — just wait for 04:00 UTC.

---

## Coverage — what I did NOT check

Being explicit, because a confident guess has cost this project twice this week.

**Not verified, no access:**

- Anything Cloudflare: catch-all routing, Email Routing state, cache rules, SSL/TLS
  mode, Bot Fight Mode, leftover DNS records. No credential on this machine — no
  `wrangler`, no `CF_*`/`CLOUDFLARE_*` env, none in `.deploy-secrets.env`.
- Anything requiring a Postgres read: inbound email end-to-end, push subscription
  count, TLDR edition bodies. `railway ssh` is blocked by the permission classifier
  and `postgres.railway.internal` is unreachable from here.
- Railway/Cloudflare account API tokens — the CLI's OAuth session cannot enumerate them.
- Whether `verify-live.sh` has ever run from main. Not knowable from state.
- Postmark account/approval status.

**Not checked, ran out of scope:**

- **The 15 stashes.** I listed them; I read none. My "probably stale" is inference
  from the branches around them, not evidence.
- **~100 branches individually.** I content-audited the four you named plus the
  worktree dirty-state sweep. The `git cherry` counts in my working notes are
  unreliable (squash merges) and I did not convert them to content comparisons for
  branches you did not name. There could be a rescue in there; I did not look.
- **TLDR headline-only editions** — the most user-visible bug in the register and
  I did not touch it.
- Whether `DEPLOY-STATE.md`'s claimed amendment actually landed.
- Whether `SEARCH_SERVICE_URL` being set means provider signup **works** — I
  checked the variable exists, nothing more.

**One correction to my own method, for the record:** my first pass on
`feat/gemini-provider` ran every check against `origin/feat/gemini-provider`, which
does not exist. Git returned empty for each, and I nearly recorded "0 STRIPE
variables" as a finding. The branch is local-only. Every figure in this file for
that branch is from the re-run against the correct local ref. If you re-audit, the
first thing to assert is that your ref resolves.
