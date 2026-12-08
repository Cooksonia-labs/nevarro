# Handover — signup architecture (2026-09-01)

> **Status: Open.** PR A landed; PR B is deliberately unstarted. Written so the
> next session starts from this file rather than from chat. Design decisions
> live in [`docs/ACCOUNT-ARCHITECTURE.md` §3](../docs/ACCOUNT-ARCHITECTURE.md) —
> read that first; this file is only what is _unfinished_ and what is _unsafe to
> assume_.

---

## What PR A landed (#449)

The **capability record**: one answer per publication to "can we serve a reader
who subscribes to this, and how".

- `NewsletterSource` gains measured feed capability (`feedState`,
  `feedMedianReadSec`, `feedItemCount`, `feedFailureReason`, `feedCheckedAt`),
  platform provenance (`platformSource`, `platformEvidence`,
  `platformCheckedAt`), per-publication signup health, `serviceState`, and
  `probedAt`/`probeVersion`.
- New `SignupRecipe` table — recipes as **data**, scoped to a platform _or_ a
  domain, with a DB `CHECK` enforcing exactly one (verified to reject both-set
  and neither-set).
- `deriveServiceState()` — pure, 8 tests, the **only** place the answer is
  computed. The stored column is its output persisted; the live path calls the
  same function.
- Backfill from the 2026-08-31 measurement of all 245 publications, shipped as
  committed data with its caveats. Dry-run by default and wired into
  `package.json`.

**Behaviour change: none.** That was the point — it could land with users
arriving.

### The measurement it encodes

245 publications, measured with the repo's own `deriveFeedUrls` + `parseFeed` and
its own excerpt threshold (median `readTimeSeconds` of 8 most recent < 90s):

|             | handler | no handler | total   |
| ----------- | ------- | ---------- | ------- |
| **FULL**    | 48      | 56         | 104     |
| **THIN**    | 7       | 41         | 48      |
| **NO FEED** | 9       | 84         | 93      |
| **total**   | 64      | 181        | **245** |

**125 (51%) are thin-or-absent feed AND no handler** — a reader subscribing to
those gets nothing useful. Full ranked list in
`apps/api/prisma/data/capability-backfill-2026-08-31.json`.

---

## What PR B was going to do, and why it is held

Two things, both of which change the **live subscribe path**:

1. **Probe at discovery, not at subscribe.** Today the feed is measured while a
   user waits. `subscribeUserToSource` should read `feedState` from the record
   and the crawler should have filled it in already.
2. **Rewire the Substack and Ghost handlers to read and write the record**
   rather than deciding independently — replacing
   `_PROVIDER_HANDLERS.get(provider)` in `services/search/app/signup.py` with a
   recipe lookup, and writing the outcome back to `signupLastOutcome` /
   `signupConsecutiveFailures`.

**Held because the maintainer was not going to be around to watch it**, and (2) is the
code path every subscribe goes through. Nothing about PR A depends on it; PR B
depends entirely on PR A, which is why the order was A then B.

### Do this when picking it up

Keep the existing `_PROVIDER_HANDLERS` dict as a **fallback**, log when it is
used, and add a test asserting the seeded recipes reproduce the dict's behaviour
exactly. A missing or malformed recipe must not be able to break subscribe for a
real user. Remove the dict only once the log line has been silent under real
traffic.

---

## The three places a platform is still hardcoded

PR A made the _record_ open-world; the code above it is still closed. Until PR B,
adding a platform still means editing all three:

| Where                                         | What                                  | Failure if missed            |
| --------------------------------------------- | ------------------------------------- | ---------------------------- |
| `apps/api/src/schemas/sources.ts:21`          | `SourcePlatform` zod enum (7 values)  | rejected at the API boundary |
| `services/search/app/signup.py:81`            | `_PROVIDER_HANDLERS` dict (2 entries) | no signup possible           |
| `.../subscriptions/provisioning-policy.ts:98` | `DOUBLE_OPT_IN_PLATFORMS` Set (4)     | wrong user-facing copy       |

`SignupRecipe.doubleOptIn` already exists to replace the third. The first should
become `z.string().max(64)` with validation moved to "is there a recipe", which
is a lookup rather than a literal list.

---

## Known gaps — read before building on today's numbers

### 1. `feedFailureReason` is sampled, not complete

The failure-reason probe (`ABSENT_404` / `BLOCKED_403` / `SOFT_404_HTML` /
`TIMEOUT_DNS` / `OTHER_<code>`) was run **only over the 84 no-feed publications
that also have no handler** — the target quadrant. A no-feed publication that
_does_ have a handler (9 of them) has `feedState = NONE` and
`feedFailureReason = null`.

Harmless today, because nothing reads the column yet. **The probe in PR B must
fill it for every publication** rather than inheriting the sampling. If you see a
null failure reason on a NONE row, that is this gap, not a probe that ran and
found nothing.

### 2. The 27 CAPTCHA-script rows are the softest number in the measurement

The platform-fingerprinting pass classified ~27 publications as carrying a
CAPTCHA script. **That is a page-inspection result, not a submission result.**

The distinction matters and it is not pedantic. A CAPTCHA script _present in the
page_ does not establish that the form _requires a solved token to submit_.
Plenty of sites load reCAPTCHA/Turnstile and never enforce it server-side, gate
only some flows, or score-and-allow rather than block. The honest statement today
is "a CAPTCHA script is present", and the useful one — "the POST is rejected
without a token" — has not been tested for a single one of them.

**PR B must not be built on that number unverified.** It decides whether those 27
are T2 (a form we can POST) or T4 (a human), which is the difference between
"buildable" and "structurally impossible" for ~11% of the catalog. Verify by
attempting one form POST per publication with a probe address and recording
whether it is accepted — which is exactly the probe-verification mechanism §3
describes, so the work is not extra.

[`generic-form-handler-estimate.md`](generic-form-handler-estimate.md) reaches the
same caveat independently from the other direction — it probed 78 of the 155
`custom` publishers with a read-only GET and states plainly that "a GET cannot see
honeypots or CSRF binding, so 'form present' ≠ 'submit succeeds'". Note the two
passes measure **different things** and their numbers should not be conflated:
that file's **9.0% CAPTCHA-gated _at the form_** is not the same population as
the ~27 rows with **a CAPTCHA script present anywhere on the page**. Both are
page inspection; neither is a submission. One POST per publication settles both.

The same caution applies to the tier counts (**T1 80 / T2 83 / T3 34 / T4 48**)
recorded in §3: those come from the fingerprinting pass and were **not
independently verified in this session**. They are the right shape to plan
against and the wrong thing to promise on.

### 3. Feed measurements have a shelf life

`morningbrew.com` served a 40-item feed on 2026-08-20 and returned **403 to every
user-agent** on 2026-08-31. The backfill data is stamped `measuredAt` and
`probeVersion` for exactly this reason. Treat anything older than a few weeks as
a hypothesis, and bump `probeVersion` when the heuristics change so old rows are
invalidated wholesale rather than silently mixed with new ones.

### 4. Redirects were followed automatically

The 245-publication measurement followed redirects, which is more permissive than
the product. If anything this **over-counts** working feeds, so the
125-publication target quadrant is a floor, not a ceiling.

---

## The one publication worth knowing about

`bitsaboutmoney.com` — **Ghost, no feed** → `SERVED_BY_SIGNUP`.

That is the hands-off end-to-end candidate: a publication where the signup
automation genuinely runs (Ghost handler exists) _and_ the email path is
genuinely needed (no feed to short-circuit it). Astral Codex Ten and Platformer
both looked like candidates and were not — their feeds deliver full text, so
`recordOnly = deliverableIssues > 0` skips the signup entirely and no mail is
ever sent to the alias.

If the next session wants to prove the chain end to end, that is the row to use.

---

## Still true from before, unchanged today

- **Inbound transport works.** 14 real messages have crossed MX → Cloudflare
  Email Routing → worker → API and been stored.
- **The classifier has never seen a newsletter.** All 14 scored ≤15 with no
  `List-Unsubscribe` / `List-Id`; they were ordinary mail. The classifier itself
  is correct on real fixtures (substack 130, mailchimp 105, plain reply −50).
- **No publisher has ever been handed an address**, because every subscribe so
  far hit the full-text-feed short-circuit.
