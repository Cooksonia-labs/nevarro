-- Serves the novelty-damping subquery in `cfCandidatesForUser`, which replaced a
-- `GROUP BY sender_id` over every ACTIVE subscription run on each Discover
-- request. That subquery is an equality on sender_id then on status, so this
-- index answers it index-only.
--
-- Without it the new query is one sequential scan PER OUTPUT GROUP rather than
-- one per request — strictly worse than what it replaced. The two must ship
-- together.
--
-- `subscriptions` previously had no sender_id-leading index at all: the unique
-- index leads on user_id and cannot serve `sender_id = ?`.
--
-- CONCURRENTLY is deliberately NOT used: `prisma migrate deploy` runs each
-- migration inside a transaction, and CREATE INDEX CONCURRENTLY cannot run in
-- one. The table is small enough that the brief write lock is acceptable; if it
-- ever isn't, build the index by hand outside the migration and make this a
-- no-op IF NOT EXISTS.
CREATE INDEX IF NOT EXISTS "subscriptions_sender_id_status_idx"
  ON "subscriptions" ("sender_id", "status");
