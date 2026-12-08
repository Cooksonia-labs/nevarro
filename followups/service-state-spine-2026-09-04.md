# The service-state spine — wired, and what is still hand-work

**Status: Open (2026-09-04)** — the architecture is in place and the reader-facing
half is live. What remains is two production backfill runs, two measurements, and
Turnstile. The paid-portal flow is done (#505).

## What "every publication has a route" now means, mechanically

`hasPathForReader(state)` is `state !== 'NEEDS_RECIPE'`, so the invariant is
exactly **"nothing rests in `NEEDS_RECIPE`"**. That is a column, not a slogan,
and it is now written by the live path.

Six things had to be true and each was separately broken:

|                          | was                                                     | now                                       |
| ------------------------ | ------------------------------------------------------- | ----------------------------------------- |
| the derivation runs      | only its own test file called it                        | called on every subscribe (#497)          |
| it can see a signup URL  | `recipe`-only, and `signup_recipes` is empty everywhere | `hasSignupUrl` makes `ASSISTED` reachable |
| the result is stored     | nothing wrote `serviceState` anywhere                   | persisted with `serviceStateAt`           |
| the client can read it   | never crossed the wire                                  | on `SourceSubscriptionStatus` (#500)      |
| a paid row is gated      | `paid` accepted by the schema, **dropped by the route** | sent and stored (#500)                    |
| a row has a page to open | nothing copied `signup_url` from the catalogue          | filled by the backfill (#507)             |

## The one that was nearly invisible

`paid` was accepted by `SubscribeBody`, documented on both union arms with the
exact reason it exists — _"a first-ever subscribe happens before any
`NewsletterSource` row exists to have been backfilled"_ — and then **dropped by
the route**, which copied `costCents` and `period` and not this. The client never
sent it either, though `NewsletterDiscover` already read `item.paid` to decide
whether to open the price portal.

So the flag reached the database only through `backfill-source-paid.ts`. A
backfill can only mark rows that exist; a first-ever subscribe is what _creates_
the row. **Production holds zero paid-domain subscriptions, so every paid
subscribe is a first-ever one** — the gate that stops us submitting a paywall
form was never armed on the only path that could arm it.

Worth remembering as a shape: a field can be defined, documented, validated and
type-checked end to end and still never travel, because nothing asserts that it
arrives.

## And the same shape again, one layer down

`signupUrl` had the identical problem and mattered more. It is what makes
`ASSISTED` reachable — the page we open with the reader's alias ready — and
without it `deriveServiceState` returns `NEEDS_RECIPE`, the modal has no handoff
link, and the reader gets a Close button. **Nothing copied it from the catalogue
onto a source row.** The catalogue has one for all 237 entries; sender-derived
rows had none.

Two independent facts, both present in the catalogue, both required by the
derivation, both silently absent from the database. Neither failed loudly,
because a column that is `null` reads as "no route" rather than "not populated" —
and those are indistinguishable to every caller.

## Still hand-work

### 1. Run the two backfills (production, needs a human) — a safety prerequisite, not housekeeping

`backfill-source-paid.ts` is the only thing that marks an **existing** source row
as charging money, and until it runs those rows are ungated.

Two mechanisms raise `paid`, and neither covers this case:

- **A subscribe from Discover** now sends it (fixed in #500) — but only for a
  publication the reader reaches through Discover.
- **`backfill-newsletter-sources.ts`**, which creates source rows from existing
  senders and from stack items, knows nothing about pricing. Every row it makes
  starts at the column default, `paid = false`.

`SourcesGrid` lists catalogued sources and subscribes by `sourceId`, carrying no
catalogue metadata — `NewsletterSourceDto` has no `paid` field — so that path
cannot raise the flag. It relies entirely on the row already being right.

So a seeded row for one of the nine paid publications is a row where a reader can
tap Subscribe and the worker will run the solver against a paywall, which is the
exact thing the gate exists to prevent. Run the paid backfill first, and the
capability one after it — the second reads `paid` when deriving the route.

**Not yet measured.** Sizing it means counting production source rows whose
domain is in the paid set with `paid = false`; remote execution against
production is blocked from the agent sandbox, so the number has to be taken by
hand. The nine domains are `stratechery.com`, `lennysnewsletter.com`,
`theinformation.com`, `thediff.co`, `semianalysis.com`,
`newsletter.pragmaticengineer.com`, `doomberg.substack.com`, `every.to`,
`slowboring.com`.

### 1b. And then the capability backfill — **the order is not cosmetic**

**Correction to an earlier version of this file**, which said running the two
backfills would fix the 21 routeless rows. On its own it would not have, and the
run would have looked like it worked.

`backfill-capability.ts` derives from `signupUrl`. **Nothing ever copied
`signup_url` from the catalogue onto a source row** —
`backfill-newsletter-sources.ts` sets it only from stack items, so the rows it
creates from existing _senders_ get none, and neither other backfill wrote it. So
the capability backfill would have read `signupUrl = null`, re-derived
`NEEDS_RECIPE`, stamped `serviceStateAt`, and reported a clean tally of exactly
the state we were trying to leave.

That is also the answer to why all 21 production rows sit at `NEEDS_RECIPE`: not
because the derivation was wrong (#502 fixed that), but because **the fact it
needs was never there**. Fixing the derivation was necessary and not sufficient.

`backfill-source-paid.ts` now fills the signup URL too (#507), fill-only, so run
it first:

```
pnpm --filter @nevarro/api exec tsx scripts/backfill-source-paid.ts             # dry run
pnpm --filter @nevarro/api exec tsx scripts/backfill-source-paid.ts -- --apply
pnpm --filter @nevarro/api backfill-capability                                  # dry run
pnpm --filter @nevarro/api backfill-capability -- --apply
```

Read both tallies rather than the exit codes. After the first, the "NOT in the
catalogue and stay routeless" list is the real backlog — those rows have no URL
and no catalogue entry, and they are the only ones that remain a dead end. After
the second, `ASSISTED` and `ASSISTED_PAID` should dominate; a large
`NEEDS_RECIPE` count means something upstream is still under-supplied.

Both scripts only ever _raise_ a flag or _fill_ an empty column; neither clears
or overwrites, so re-running either is safe and a caller that does not know
cannot un-gate a paywall we do.

### 2. `PaidNewsletterPortal` — fixed in #505

It offered "Continue to pay on {domain} ↗", which opened a tab and recorded
nothing, beside "Add to my subscriptions ($150/yr)", which wrote a priced
subscription with no evidence of payment. Unordered and independent, so a reader
could record a purchase they never made and one who did pay left no trace.

Now one sequence — pick a plan, pay on their site, tell us — with the confirm not
existing until the handoff has happened. The escape hatch for someone who
_already_ subscribes stays, because refusing that would be a new dead end, but as
the quietest control in the modal rather than the one that looks like the way to
subscribe.

### 3. Two measurements not yet taken

- **The oracle.** Two consecutive Morning Brew editions with `deliveredToUserId`
  set. Not yet fired. Rules in [`edition-oracle-what-counts.md`](edition-oracle-what-counts.md)
  — no inserted row, no replayed message, no `ACTIVE` except by delivered mail.
- **The 24 disclosure rows**, re-measured now that trigger scoring (#492) is
  live. The last figure predates it, so it understates what the solver reaches.

### 4. Turnstile

Cloudflare Turnstile on `/auth/register` and `/auth/waitlist` — chosen, never
started.

## What must not be "tidied"

- **`paid` and `hasSignupUrl` stay optional on `CapabilityInput`.** Twenty-six
  rule tests vary one axis at a time and should not have to restate the others.
  Production safety comes from `serviceStateForSource`, which takes the source
  row, plus the guard in `service-state-single-entry-point.test.ts` that forbids
  any other production call to the raw derivation.
- **An underived row renders as our gap, not as "tick a box".** We do not know
  that a publisher asked for a human, so we must not say one did.
- **Only a delivered edition promotes a subscription to `ACTIVE`.** The polling
  added in #498 makes the UI _notice_ that happening; it must never make the
  green check appear before the edition lands.
