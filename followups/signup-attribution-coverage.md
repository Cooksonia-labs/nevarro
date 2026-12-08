# Signup attribution — what it covers, and what it does not

> **Status: Open** — shipped for password signups on 2026-09-13. Three signup
> paths exist; one of them is now attributed. The gaps below are **not** bugs in
> the feature; they are the reason no report may present "organic signups" as a
> share of all signups without stating the denominator.

## What now works

`POST /auth/register` records a row in `signup_attribution` (`userId` FK,
`landingPath`, `referrerHost`, four UTM columns, `createdAt`). The client captures
first-touch landing path and referrer host per tab in
`apps/web/src/lib/attribution.ts`; the server re-checks and re-redacts every value
in `apps/api/src/services/signup-attribution.ts`.

Before this, **no signup in the product's history had attribution stored**.
`Signup.tsx` had been sending `metadata` since the waitlist work, `SignupBody` had
no such key, and Zod strips unknown keys by default — so it was discarded inside
`parse()` on every signup, silently, with no column anywhere to make the absence
visible.

## Gap 1 — OAuth signups are not attributed (Google, Apple)

`findOrCreateGoogleUser` and `findOrCreateAppleUser` create users on a path the
browser reaches by being redirected away to the provider and back. The client
never posts a body on that path, so it sends no landing path and no referrer, and
no row is written.

This is a **measurement** gap, not a data-loss one, and it is load-bearing for how
numbers get reported: of the three production accounts as of the 2026-09-12
baseline, **one is OAuth**. A weekly report that divides attributed organic
signups by total signups would understate organic by however many OAuth signups
there were, and the error grows with OAuth adoption.

**Until this is closed, every report states three numbers separately and never
merges them: attributed signups, unattributed signups (OAuth / mobile / pre-dating
this change), and total.** "Direct" means a row exists with a null
`referrerHost` — it never means "no row".

Closing it means carrying the attribution through the provider round trip. The
obvious vehicle is the OAuth `state` parameter, which already survives the
redirect and is already validated. That was left out of this change because it
touches the OAuth flow's CSRF surface, which deserves its own review rather than
a ride-along on a marketing measurement.

## Gap 2 — the mobile app sends no attribution

`apps/mobile` posts to the same endpoint without the new fields. A mobile signup
therefore produces no row, exactly like OAuth. Recorded rather than silently left;
there is no app-store install referrer plumbing in the repo at all, so this is a
larger piece of work than adding two fields.

## Gap 3 — `WaitlistEntry` still cannot be joined to a conversion

`WaitlistEntry` has `source` + `metadata` and **no `userId` FK**, so attribution
captured at waitlist time cannot be connected to the account that eventually
signs up. `followups/landing-waitlist-quiz-loose-ends.md` documented this before
this work and it is unchanged by it. The new table has the FK the waitlist table
lacks, which is part of why it is a table rather than columns on `users`.

## Gap 4 — organic still cannot be separated from direct

`referrerHost` distinguishes _a_ referrer from none, which is not the same as
distinguishing organic search from direct. Attributing a visit to organic search
needs a Search Console property, and none exists — see
`followups/seo-baseline-2026-09-12.md`. Until one does, a referrer host of
`www.google.com` is evidence of a Google referral and nothing more precise, and
**cost per organic signup remains uncomputable** (the other input, spend, is
recorded nowhere in this repo either).

## What is deliberately not stored, and why

No IP, no user agent, no full referrer URL, no landing query string. Attribution
answers "which channel", and none of those are needed to answer it.

The query string is dropped **wholesale rather than filtered**, in both the client
and the server. A filter is a list of the token shapes somebody thought of; a
share link is a capability, and `/s/<token>` is the entire permission to read that
edition. A visitor can land on a share link and then sign up, so the landing path
is a live route by which a token would otherwise reach the database. Order matters
in `redactLandingPath` and is pinned by a test: the query is stripped _before_
token segments are redacted, because the segment regex stops at `?` and would
leave a token sitting inside a query string untouched.

`STATE-OF-PLAY` records that the Cloudflare beacon was disabled for reporting
`/s/<token>` paths. Re-introducing that leak on our own infrastructure would be
worse, not better, because we would own it.

## Verification

- `pnpm --filter @nevarro/api exec vitest run tests/signup-attribution.test.ts` —
  16 tests, including the end-to-end oracle (a signup carrying a landing page, row
  read back out of Postgres) and the cascade-on-delete check.
- `pnpm --filter @nevarro/web exec vitest run tests/attribution.test.ts` — 12 tests.
- **Each guard was proven to bite**, by breaking it and confirming the specific
  assertions fail: redaction removed → the unit test _and_ the stored-row test
  fail; query-stripping removed → the query test fails; the write unwired → the
  oracle and both stored-row tests fail. A green run on a redaction that never
  fires is not evidence.

The migration is **hand-written, not `prisma migrate diff` output**. The generated
diff also wanted to drop three raw-SQL indexes — including the two pgvector HNSW
indexes the recommender reads on every request — because Prisma's datamodel cannot
see indexes created by raw SQL and reads them as drift. The reasoning is repeated
in a comment at the top of the migration so the next person to regenerate it sees
it there.
