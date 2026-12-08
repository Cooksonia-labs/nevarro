# PgBouncer connection pooling for Railway Postgres

**Status: Open — deliberately not implemented (2026-08-19)**

Not done because it requires editing `apps/api/prisma/schema.prisma`, and the first
Railway deploy was explicitly shipping a _verified artifact_ (`main` @ `8967315`). Any
application code change invalidates that verification. Logged here instead.

---

## The problem it solves

Prisma's default connection pool is `num_cpus * 2 + 1`, computed from the **host's** core
count, not from any per-service quota. On Railway the api container sees 48 cores, so on the
first deploy it opened a pool sized **97**.

Measured against the live database on 2026-08-19:

|                                  | value  |
| -------------------------------- | ------ |
| `max_connections`                | 100    |
| `superuser_reserved_connections` | 3      |
| **usable by application roles**  | **97** |

So a single service was provisioned to consume 100% of the database, leaving nothing for
`prisma migrate deploy`, a `psql` session, the worker, or the search service. Two services at
the default would be ~2× oversubscribed. The failure mode is
`FATAL: sorry, too many clients already` — hitting every service at once, surfacing as random
500s and a flapping `/ready`, with nothing in the app logs pointing at connection count.

## What was done instead (the stopgap, currently in production)

Per-service `?connection_limit=N` appended to the `DATABASE_URL` reference. The Postgres
URL carries **no query string of its own**, so `?` is correct (not `&`), and the Railway
reference survives interpolation:

```
DATABASE_URL = ${{Postgres.DATABASE_URL}}?connection_limit=25
```

Sizing accounts for Railway overlapping old and new containers during a deploy, which
briefly **doubles** each pool — so each number is really a per-service-pair budget:

| Service                | limit            | peak during its own redeploy |
| ---------------------- | ---------------- | ---------------------------- |
| `api`                  | 25               | 50                           |
| `worker`               | 10               | 20                           |
| `search`               | 10 (wave 2)      | 20                           |
| `crawl`                | 5 (wave 2, cron) | 10                           |
| **steady state total** | **50**           | —                            |

Leaves ~47 spare at steady state. Only an all-four-simultaneous redeploy would approach the
97 ceiling, and `crawl` is a daily cron rather than a long-lived pool.

## Trigger — implement PgBouncer when either becomes true

1. **`api` runs more than one replica**, or
2. **`search` + `crawl` push steady-state connections past ~60.**

Until then the stopgap is adequate and cheaper to reason about.

## Why it is not a drop-in

`apps/api/prisma/schema.prisma` currently has only:

```prisma
datasource db {
  provider   = "postgresql"
  url        = env("DATABASE_URL")
  extensions = [citext, vector]
}
```

There is **no `directUrl`**, and no `pgbouncer` handling anywhere in the repo (verified by
grep across `apps/api/prisma` and `apps/api/src`). Two things break if `DATABASE_URL` is
simply repointed at a transaction-mode pooler:

- **Migrations.** `prisma migrate deploy` runs inside the api container's `CMD`
  (`apps/api/Dockerfile:62`) and needs a **direct** connection. Through PgBouncer it fails or
  misbehaves. This is exactly what Prisma's `directUrl` exists for.
- **Prepared statements.** Transaction-mode pooling breaks them unless the pooled URL carries
  `pgbouncer=true` (equivalently `statement_cache_size=0`).

## Safe resume sequence

1. Add `directUrl = env("DIRECT_DATABASE_URL")` to the `datasource db` block. Keep
   `url = env("DATABASE_URL")`.
2. Enable the pooler: `railway postgres pgbouncer` (subcommand exists on CLI 5.41.3 —
   `railway postgres --help` also lists `pitr` and `ha`).
3. Set per service:
   - `DATABASE_URL` → the **pooled** endpoint **plus `?pgbouncer=true`**
   - `DIRECT_DATABASE_URL` → `${{Postgres.DATABASE_URL}}` (direct, unpooled)
4. **Drop the `?connection_limit=N` stopgap** from `DATABASE_URL` — with a pooler in front it
   is no longer the right lever, and leaving both is confusing.
5. Deploy `api` and confirm from the runtime log that `prisma migrate deploy` still reports
   `All migrations have been successfully applied` — that is the check that proves `directUrl`
   is wired correctly. A pooled migration failure is the whole reason this is not a drop-in.
6. Re-measure: `SELECT count(*) FROM pg_stat_activity;` against the ceiling, under load rather
   than at idle.

## Verification notes carried over from the deploy

- Query the database via `railway ssh --service Postgres psql -U postgres -d railway -c "…"`.
  This needs `ssh.railway.com` in `~/.ssh/known_hosts` (added 2026-08-19,
  `SHA256:+S1xg92FrnHz6pY3bpkmh1OGtWQGNANXilPzlxA7B1g`) and a registered key
  (`railway ssh keys add`). Without both it fails with a bare `Host key verification failed`.
- `railway variable list` **resolves** Railway references; `railway environment config` shows
  the **stored** form. Use the latter to confirm a `${{…}}` reference survived intact.
