# Account entity — loose ends

**Status: Open** — the architecture shipped 2026-08-09 as PRs #332–#336. The
address is now a first-class entity that can rotate, be suspended, and is never
re-issued. Rotation and suspension **got their first callers 2026-08-14** (see
"Now built"); what remains below is deliberately not built yet.

## What shipped

- `Account` (1:1 with `User`) + `AccountAddress`, a permanent address
  reservation ledger. `account_id` is nullable `ON DELETE SET NULL` so a
  deleted account leaves a tombstone and its address can never be minted for
  someone else while a publisher is still mailing it.
- `services/accounts/` — mint, rotate (90-day grace), suspend,
  `resolveAccountFromRecipient`.
- An account tier in the ingestion worker, between the per-subscription alias
  and the `INGEST_MODE` branch. Attribution only: master mode still stores one
  global issue per edition.
- `raw_inbound_emails.message_key` — delivery-level idempotency keyed on
  provider + Message-ID + envelope recipient.
- The per-source alias is finally handed to publishers (it was minted after the
  signup attempt, so it had never reached one).
- `users.flimsi_address` dropped; `services/search` reads the accounts tables.

## Not built

## Now built (2026-08-14)

- **`scripts/rotate-address.ts`** — `pnpm --filter @nevarro/api rotate-address`.
  Dry run by default, `--commit` writes, `--grace-days N` overrides the 90-day
  default, `--force` overrides the new guard below. A route still needs a
  product decision first (the address is deliberately not user-visible), but an
  operator no longer needs a REPL.
- **`scripts/account-status.ts`** — suspend / re-enable, same dry-run shape.
- **`reenableAccount`** — `disableAccount` shipped with no inverse, which made
  suspension a one-way door outside a REPL. Address reservations survive
  suspension untouched, so restoring service is only a status flip.
- **`getRotationStatus` + a second-rotation guard.** `Account.rotatedAt` was
  written and read by nothing, so "you rotated 3 days ago" was unanswerable.
  `rotateInboundAddress` now **refuses** when a previous rotation is still
  inside its window, unless `force` is passed — the ledger tolerates any number
  of retired rows, but every one of them keeps accepting mail until its own
  `graceUntil`, so rotating twice in a week silently widens the surface it was
  meant to narrow.
- **`tests/db/account-service.test.ts`** — the file had **no tests at all**.
  Correcting the earlier claim in this doc that "`rotateInboundAddress` is
  tested": it was not. `resolve-account.test.ts` hand-inserts
  `retiredAt`/`graceUntil` rows, which proves the _resolver_ reads them and says
  nothing about whether rotation ever writes them — the two halves were each
  verified against an assumption about the other. 11 tests now call the real
  function and route against what it wrote.

**Verified against the real dev DB**, not just in tests: rotate `--commit`
minted a new primary and retired the old one; a second rotation was refused with
the open-window message; suspend and re-enable round-tripped; and the retired
address resolved _inside_ the window and was dead at +31d with a 30-day grace.
Throwaway account and its tombstones cleaned up afterwards.

## Still not built

- `[backend]` **No route for either.** Both are operator scripts. A user-facing
  rotate needs the product decision about surfacing the address at all.
- **`Account.deletedAt` is unreachable.** `DELETE /auth/me` hard-deletes and
  cascades; the column is speculative. The real never-reissue guarantee lives
  in `AccountAddress`, not here.
- **The address is still internal-only** — deliberately, per the standing
  decision that forwarding is not a user-facing pathway. Revealing it means
  undoing `tests/subscription-email-privacy.test.ts` and rewriting the
  Privacy/FAQ copy that was reworded off it.

## SUSPENDED is not a delivery kill switch under the default mode

Found 2026-08-14 while writing `scripts/account-status.ts`, and not previously
recorded anywhere. `AccountStatus.SUSPENDED`'s schema comment says "Inbound mail
is refused". That is only true under `INGEST_MODE=forwarding`. **The default is
`master`.**

`resolveAccountFromRecipient` does skip a non-ACTIVE account, so a suspended
account resolves to nothing. What that _does_ diverges completely:

- **`forwarding`** — `email-ingestion-worker.js` marks the edition `discard` /
  `no-matching-user` and drops it. Works as advertised. (Note it is discarded,
  not queued: a suspension costs the reader those editions permanently.)
- **`master` (default)** — the `if (!masterMode)` branch is skipped entirely.
  The edition is still stored once globally and still fanned out to every ACTIVE
  `Subscription`, which is what actually decides delivery. All that changes is
  that a new subscription is no longer auto-created from the envelope, and the
  attribution tier logs `sender` instead of `account`.

So under the shipped config, suspension is an **attribution and enrolment**
switch. Cutting delivery today means acting on the subscription rows. Either the
schema comment should be narrowed to say so, or master mode should consult
account status before fanning out — that is a product call, not a bug fix, so it
is recorded rather than changed.

## Things worth knowing before touching this

- ~~**The privacy test only scans for `@in.nevarroapp.com`.**~~ **Closed
  2026-08-14.** `INBOUND_ADDRESS_DOMAINS` + `containsInboundAddress` in
  `services/accounts/inbound-address.ts` are now the single list, and every
  assertion in `subscription-email-privacy.test.ts` scans through them. This was
  not hypothetical: the first dev account the new rotate script was pointed at
  holds `u-4kvx02Hy@in.flimsi.app`, so a leak of it would have sailed past the
  old scan — and the setup guards would have _failed_ rather than scanned had a
  legacy account ever been the fixture. **That list must never become a routing
  filter**; the resolver matches stored addresses and never checks a domain, and
  the constant's doc says so.
- **`INBOUND_DOMAIN` is a minting input, never a routing filter.** Two domains
  are live. Any code that validates a recipient's domain against config will
  break delivery for every legacy account.
- **Test fixtures must clear `accountAddress` between tests.** The reservation
  survives user deletion by design, so a fixture reusing a fixed address
  collides on the unique index. `email-ingestion.test.js`'s `beforeEach` shows
  the pattern.
- **Local full-suite runs are flaky while a dev API is up on :3000.** Per-file
  `migrate deploy` drops Postgres connections other workers hold, producing
  `57P01` / `P1017` / "database does not exist" in bulk. `pnpm test --
--no-file-parallelism` is clean, and CI is the real gate. See
  `project_flimsi_api_test_flake_under_dev_servers`.
