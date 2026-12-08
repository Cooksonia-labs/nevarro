# Muted variants: the mechanism is live, the Morning Brew rule is not

**Status: Answered 2026-09-05 — do NOT arm the rule.** Production checked; the variant is not there.

The general muted-variant mechanism shipped (branch `feat/muted-variants`).
`MUTED_VARIANTS` in `apps/api/src/services/email/muted-variants.ts` is
**deliberately empty**, so nothing is suppressed today. Arming the first rule
needs evidence this environment does not contain.

## What was asked for

Ban the "1 Minute Morning Brew" variant — the abridged spin-off Morning Brew
sends from the same address as the daily, so there is no catalog row to
unsubscribe from and no sender to block without losing the daily too.

## Production, checked 2026-09-05 — the variant does not exist there either

Run inside the Railway `api` container (the DB is internal-only, so this cannot be
reached from a laptop):

```
railway ssh --service api "./node_modules/.bin/tsx scripts/morning-brew-evidence.ts"
```

```
== senders on morningbrew.com ==
  crew@morningbrew.com  "Morning Brew"

== distinct stored subjects (2) ==
     1  ☕️ Fanciful food
     1  ☕️ Hello, Cybercab

== raw inbound from morningbrew.com (3) ==
  2026-09-04T09:40  From: crew@morningbrew.com  Subject: ☕️ Hello, Cybercab             List-ID: (none)
  2026-09-03T09:54  From: crew@morningbrew.com  Subject: ☕️ Fanciful food               List-ID: (none)
  2026-09-03T03:45  From: crew@morningbrew.com  Subject: ☕️ Caution: Morning Brew coming in hot  List-ID: (none)

== totals ==
  raw_inbound_emails=21  newsletter_issues=263
```

(Totals differ from dev — 9 / 5040 — which is how you know it is production.)

**Three findings, in order of importance:**

1. **There is no "1 Minute Morning Brew" variant.** All three messages carry the `☕️`
   prefix of the ordinary daily. Nothing here is a second product.
2. **There is no `List-ID` header at all** — not on any of them. That removes the
   strongest matching field before it was ever used. A future rule for this publisher
   could only key on `subject` or `fromName`, both far weaker, so the domain gate and an
   anchored pattern matter more here than the design assumed.
3. `☕️ Caution: Morning Brew coming in hot` (2026-09-03 03:45) never became an edition —
   consistent with a signup-confirmation rather than an issue. Unrelated to muting, but
   worth knowing it is the reason the raw count (3) exceeds the edition count (2).

**So the rule stays unarmed, and that is now a conclusion rather than a gap.** Arming a
guessed pattern against a publisher that sends one product, with no `List-ID` to
disambiguate, is precisely the way to suppress the real daily.

**What would reopen this:** a reader actually reporting the variant, plus a raw inbound row
to match it against. Re-run the probe above; if a message appears whose subject is not the
`☕️` daily, that is the evidence to build the rule from.

## Why no rule was armed (original dev-DB finding)

**The variant does not exist anywhere in this checkout or in the dev database.**
Searched 2026-09-04:

| Where                                                                                                                               | Result                                                                                                                                                                              |
| ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `grep -rI` across the repo (code, fixtures, catalog, docs) for `1 minute` / `1-minute` / `1minute` / `one minute`, case-insensitive | **0 hits**                                                                                                                                                                          |
| `services/search/data/seed_newsletters.json`                                                                                        | one Morning Brew entry (`morningbrew.com`, sailthru), no variant row                                                                                                                |
| `newsletter_issues WHERE subject ILIKE '%minute%'`                                                                                  | **0 rows**                                                                                                                                                                          |
| Morning Brew editions in the dev DB                                                                                                 | 200, all synthetic from `prisma/seed-demo.ts`, six rotating subjects (`supply chains, briefly`, `franchise economics is broken — here's the fix`, …), storage keys under `preview/` |
| `raw_inbound_emails` from `morningbrew.com`                                                                                         | **0 rows** — there are only 9 real inbound messages in the whole database (Stratechery, Astral Codex Ten, health-check probes)                                                      |

So the actual subjects, `From` headers and `List-ID` values that distinguish the
variant from the daily could not be reported, and the brief is explicit that a
pattern must not be guessed: a loose match suppresses the real daily edition,
which is the edition another branch is currently proving arrives end to end.
An unarmed table is the safe state — it suppresses nothing.

## What the rule will be able to key on

`List-ID` is the strongest signal and is **only available at ingest**. It is
parsed into `ParsedEmail.headers` and scored by `newsletter-detector.js`, but it
is never persisted to a column — it survives only inside
`raw_inbound_emails.raw_payload.Headers[]`. `NewsletterIssue` carries no sender
address and no list identity at all, only `senderId` and `subject`. Two
consequences:

- a `listId` rule cannot be applied retroactively to editions already stored;
- the real Substack mail in the dev DB shows the shape a rule would match, e.g.
  `List-ID: Astral Codex Ten <astralcodexten.substack.com>`, and the one
  Mailchimp fixture carries `List-ID: Morning Brew Daily <daily.morningbrew.com>`
  — note that names the **daily**, so a `listId` rule keyed on the variant's own
  list name would separate them cleanly.

## Safe resume

1. Get one real message: either a `.eml` export of a "1 Minute Morning Brew"
   delivery dropped into `dev/eml-drop/`, or a production
   `raw_payload -> 'Headers'` dump for `crew@morningbrew.com` over a few days.
2. Compare it against a real daily on `subject`, `From` and `List-ID`. Prefer
   whichever field differs structurally rather than by wording.
3. Add one entry to `MUTED_VARIANTS`. Anchor the pattern. Keep `senderDomain`
   exact — the domain gate is what stops a rule reaching another publisher.
4. Extend `apps/api/tests/db/muted-variant-suppression.test.ts` with the real
   daily's subject/List-ID as the _must-not-match_ case. The mechanism's own
   tests already cover domain containment, absent fields and stateful regexes.

## Not blocked on this

The mechanism itself is complete and tested: ingest sets
`NewsletterIssue.mutedVariant` inside `storeEmailIssue` (so all three worker
paths are covered, not one call site), and the flag is excluded from the inbox
list, folder counts, the list serializer, Top pick, the digest list _and_ its
count, and the Typesense `discoverable` field. Reads by explicit id still
resolve — suppression, not deletion.
