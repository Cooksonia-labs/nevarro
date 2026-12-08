# Handover — Morning Brew is subscribed; the classifier is now the blocker

> **Status: Superseded 2026-09-03, later the same day.** Read the correction
> below before acting on anything in this file. The diagnosis it opens with —
> "the classifier is the blocker" — was drawn from the **welcome mail**, and is
> wrong about the real edition. Kept intact because the reasoning it records is
> still worth reading, and because rewriting a handover to look right after the
> fact destroys the audit trail.

## Correction

A second Morning Brew message arrived at **09:54** the next morning:
`☕️ Fanciful food`, 14,745 characters of text body, the genuine daily edition.
It scored **55** and classified `newsletter` **under the unchanged
classifier**. So a real edition was never being discarded.

What this file measured at 03:45 — `☕️ Caution: Morning Brew coming in hot`,
score 35 — is the **welcome mail**: _"Thanks for signing up… Here's what to
expect… Let's make sure Morning Brew goes straight to your inbox."_ Under
`edition-oracle-what-counts.md` that is transactional and **does not satisfy
the oracle**, so its score was never the thing standing between us and a
delivered edition.

The real blocker was the second one this file lists, not the first: the
edition had **no route to a subscribed row**, because Morning Brew rejects
plus-addressing and mail arrives on the bare account address. Fixed in **#478**
(sender-domain binding, Tier 0.75) and **#479** (bind only a subscription our
own signup ran for — the shipped #478 rule would have refused, because
ingestion had already minted a duplicate `morningbrew.com` subscription).

The classifier defects this file names are real and were fixed in #478 anyway,
because the real edition cleared the bar by only 5 points and only because it
happened to carry `Precedence: bulk`:

- `personal-reply-to: -20` fired on `crew@` → `crewreplies@`, one publisher's
  two role mailboxes. Now `third-party-reply-to`, cross-registrable-domain only.
- `List-Unsubscribe-Post` now scores +10.
- Body extraction: **not a scoring defect.** `html-ratio` scored correctly at
  +15; `TextBody` was genuinely empty on that message. Still worth fixing for
  the stored snippet, still open.

**Do not** start from "score `List-Unsubscribe-Post`, this is the one that
produces the first delivered edition." It was not.

## Where the chain actually is

```
tap → alias → submit → publisher accepts → mail arrives → [BLOCKED HERE] → edition → ACTIVE
```

Everything up to and including **real Morning Brew mail arriving in our inbox**
now works. The last hop fails.

## Tonight's headline: real Morning Brew mail arrived and was thrown away

```
2026-09-03T03:45:00
  from      crew@morningbrew.com
  to        u-xxxxxxxx@in.nevarroapp.com        (bare address — see below)
  subject   ☕️ Caution: Morning Brew coming in hot
  auth      pass
  score     35        classification: unclassified
  signals   ['list-unsubscribe:+40', 'html-ratio:+15', 'personal-reply-to:-20']
  headers   List-Unsubscribe: <https://link.morningbrew.com/oc/6a98ec…>
            List-Unsubscribe-Post: List-Unsubscribe=One-Click
  body      3,809 chars
```

`NEWSLETTER_THRESHOLD = 50` (`apps/api/src/services/email/newsletter-detector.js:14`).
It scored **35**. So a genuine publisher bulk email — carrying both
`List-Unsubscribe` **and** `List-Unsubscribe-Post: One-Click` — was classified
`unclassified` and never became an edition. `deliveredToUserId` is still 0.

This is exactly the risk flagged in `edition-oracle-what-counts.md` as _a
prediction to verify rather than assume_. The prediction was wrong: I expected
`List-Unsubscribe` to carry a real edition over the line. It does not, on its
own.

### Three separate defects in that one message

**1. `List-Unsubscribe-Post` is not scored at all.** It is RFC 8058 one-click
unsubscribe. Nothing sends that header except a real, compliant mailing list —
it is arguably the single strongest bulk-mail signal available, and it is worth
nothing today. **This is the fix that unblocks tomorrow.**

**2. `personal-reply-to: -20` fires on role addresses.** `crew@morningbrew.com`
is a team mailbox, not a person. The penalty exists to catch a human replying to
a thread; `crew@`, `hello@`, `team@`, `noreply@` should not trip it. This same
−20 also sank the Bits about Money confirmation (score −5).

**3. Body extraction is returning CSS.** `bodyHead` for this message is
stylesheet text (`*{box-sizing:border-box}…`), which means `TextBody` was empty
and the HTML strip is not removing `<style>` blocks before measuring. That
corrupts `html-ratio` scoring and would corrupt any stored edition body.
`visibleTextOf` in `solve-form-browser.ts` already strips `<script>`/`<style>`
correctly — the ingestion path needs the same treatment.

**Do not simply lower the threshold.** 50 is defensible; the scoring is what is
wrong. Lowering it would let genuinely personal mail through, which is the
sealed-box risk the detector exists to manage.

## Second blocker: the message did not attach to the subscription

`subscriptionId: None` on that row. It arrived at the **bare** account address,
so alias routing could not apply, and sender-based routing did not match either
— the Morning Brew `NewsletterSender` is
`feed+morningbrew-com@discovered.flimsi.local` (a discovery-synthesised sender),
while the mail comes from `crew@morningbrew.com`.

So even with the classifier fixed, the edition would store against a _new_
sender rather than the subscribed one, and `deliveredToUserId` would stay null.

**Why it is on the bare address:** Morning Brew rejects plus-addressing —
measured, `+` → `202 {"message":"Something went wrong."}`, bare → `200`. PR #477
adds the automatic fallback. The documented trade (`ingest-alias.ts`) is that
such mail routes by sender rather than by alias, which is precisely the path
that is now broken for this publication.

## What is done and deployed

| PR   | State                                                                                   | What it fixed                                                                                    |
| ---- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| #475 | merged, deployed, verified on the running containers                                    | Confirmation reader gate 1 read `provisionState`; unreachable for every feed-parsing publication |
| #476 | merged, deployed, verified (`sweepStuckSubscriptions` = 0, sweeper correctly not armed) | The tap created a row and never reached a publisher                                              |
| #477 | **open**                                                                                | Submit control clicked cookie banners; no plus-tag fallback; Morning Brew catalog data           |

Morning Brew in production: `NewsletterSource` created,
`Subscription.sourceId` linked, `signup_url` corrected to `/subscribe`.
Publisher-side record confirmed: user `GeynF8JyWjz5wDZZu86PNyVp`, referral code
`2bb41d6e`, vertical `daily`.

The row currently reads `subscribeState: RUNG_DOWN`, `subscribeFailures: 1`.
That is **stale** — it records the failed aliased attempt, not the successful
bare one that followed by hand. It is non-terminal so it does not block a
confirmation, but it does not reflect reality either.

## Tomorrow, in order

1. **Score `List-Unsubscribe-Post`** in `newsletter-detector.js`, with a fixture
   built from this exact stored message (id retrievable by subject). Bite-check
   it. This is the one that produces the first delivered edition.
2. **Stop `personal-reply-to` penalising role addresses** (`crew@`, `team@`,
   `hello@`, `noreply@`, `news@`).
3. **Strip `<style>`/`<script>` before body extraction** in the ingestion path.
4. **Make sender-based routing reach the subscribed row** when mail arrives at
   the bare address from a publisher whose catalogued domain matches.
5. Re-check `deliveredToUserId` after the next Morning Brew send (daily, so
   ~24h). That is the T5 oracle.

## Standing rules that still apply

- **Never manufacture the oracle** — no inserted issue row, no synthesised
  message, no `ACTIVE` except by genuinely delivered mail
  (`edition-oracle-what-counts.md`).
- **Measure where the solver runs.** Every local corpus number is suspect;
  `morningbrew.com` was declared structurally unreachable from a flagged sandbox
  egress and returns 200 from production (`measure-where-it-runs-egress.md`).
- Candidate and verified counts never merge.
