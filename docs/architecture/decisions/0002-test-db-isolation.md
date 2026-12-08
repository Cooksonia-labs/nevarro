# ADR 0002 — Database-per-worker for test isolation

- **Status:** Accepted
- **Date:** 2026-05-17

## Context

The API uses Prisma against PostgreSQL with two extensions (`citext` for
case-insensitive emails, `pgvector` for future similarity work). We need a way
to run Vitest test files in parallel without cross-pollution and without
leaking state between runs.

The classical options for Prisma + Postgres test isolation are:

1. **Per-test-file transaction.** Wrap each test file's operations in a Prisma
   `$transaction` and roll back at the end.
2. **Schema-per-worker.** Each Vitest worker gets its own Postgres schema; the
   migration runs against that schema; the schema is dropped on teardown.
3. **Database-per-worker.** Each Vitest worker gets its own Postgres database;
   migrations run from scratch; the database is dropped on teardown.

The spec for Step 4 listed (1) and (2) as the two candidate patterns.

## Decision

Use **database-per-worker**. Each Vitest worker recreates a database named
`flimsi_test_w<workerId>` before any tests in that worker run, applies the
Prisma migrations against it, hands out a `PrismaClient` bound to it, and
drops the database on teardown.

## Why not the other options

### Per-test-file transaction

Prisma's interactive transactions (`prisma.$transaction(async (tx) => …)`)
auto-commit on callback return. To force a rollback you'd have to throw out
of the callback or pass the transactional client around as `tx`, which means
every service function under test has to accept an injected client. That's a
real architectural change for what should be a test-infra detail, and Prisma's
default 5-second transaction timeout makes it brittle for any test that does
non-trivial work.

There are community libraries (`@quramy/jest-prisma`, similar shims for
Vitest) that paper over this, but adopting one is a meaningful dependency
commitment for a Phase 1 codebase with one test.

### Schema-per-worker

The textbook "schema-per-worker" pattern collides with our extension setup.
Prisma's generated migration emits `CREATE EXTENSION IF NOT EXISTS "citext"`
with no schema qualifier. PostgreSQL installs extensions **once per database**
and pins them to a single schema (the search path's first writable schema at
install time, normally `public`). When Prisma then runs the migration against
`?schema=test_worker_X`, the `IF NOT EXISTS` skips because `citext` is already
in `public`, and the subsequent `"email" CITEXT` column reference fails with
`type "citext" does not exist` — because the per-connection search path is
just `test_worker_X`, which doesn't include `public`.

Prisma's `DATABASE_URL` honors `?schema=` but not `?options=-c search_path=…`,
so we can't widen the search path through the connection string. Workarounds
(moving the extension via `ALTER EXTENSION … SET SCHEMA`, dropping and
recreating per schema, running `SET search_path` on every checkout) all push
infrastructure complexity into the test layer.

## Consequences

- **Isolation is total.** Each worker's database is independent — no chance of
  one worker's data, migrations, or extensions leaking into another's.
- **Extensions just work.** Each test database gets `citext` and `vector`
  installed fresh during migrate, exactly as production does.
- **Setup cost is higher.** A full `prisma migrate deploy` runs per worker.
  For Phase 1's single test this is ~1 second; once tests grow we'll want
  Vitest's `globalSetup` so migrations don't re-run per file.
- **Requires `CREATEDB` privilege.** The connection used by tests must be
  able to create and drop databases. Our local dev `flimsi` user is a
  superuser via Docker defaults, so that's fine; CI will need the same.
- **Database name leak on crash.** If a test worker is killed mid-run, the
  per-worker database stays around. Acceptable for now; if it becomes annoying
  we can add a periodic prune of `flimsi_test_w%` databases on setup.

## Triggers to revisit

- Tests take longer than ~10 s of fixture setup overhead across the suite.
- We start running tests against managed Postgres (Neon, RDS) where dropping
  databases is slow or restricted.
- We need transactional rollback semantics for testing (e.g. retry behavior).
