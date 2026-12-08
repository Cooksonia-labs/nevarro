-- Bounds the sweeper's re-derivation of RUNG_DOWN rows.
--
-- Without it a publication that fails every attempt is re-enqueued on every
-- two-minute sweep, for ever. The per-domain limiter throttles the rate but
-- never stops it, so the result is a permanent low-grade hammering of somebody
-- else's server that produces no log line anyone would look twice at.
--
-- Starts at 0 for every existing row: the column counts a *current* run of
-- failures, and no run is in progress at migration time.
ALTER TABLE "subscriptions"
  ADD COLUMN "subscribe_failures" INTEGER NOT NULL DEFAULT 0;
