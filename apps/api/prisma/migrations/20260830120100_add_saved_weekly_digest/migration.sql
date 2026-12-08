-- The weekly "what you saved" email: a separate send from the daily digest,
-- carrying only the editions the reader saved in the last seven days.
--
-- These columns sit on `user_digest_preferences` rather than in a new table
-- because they describe the same kind of thing — a scheduled outbound email the
-- reader controls — and they deliberately reuse the existing
-- `send_hour`/`send_minute`/`timezone` on this row. One clock to reason about
-- means one class of timezone bug instead of two.

-- Off by default. The daily digest defaults on because every reader has an
-- inbox; not every reader saves anything, and a weekly email that is reliably
-- empty is just spam.
ALTER TABLE "user_digest_preferences" ADD COLUMN "saved_weekly_enabled" BOOLEAN NOT NULL DEFAULT false;

-- 0 = Sunday, matching `days_of_week` on this same row.
ALTER TABLE "user_digest_preferences" ADD COLUMN "saved_weekly_day" INTEGER NOT NULL DEFAULT 0;

-- Its own idempotency watermark, deliberately not shared with `last_sent_at`:
-- one column for both sends would let whichever email went out first suppress
-- the other for the rest of that slot.
--
-- Nullable with no default. NULL means "never sent" and the sweep treats the
-- first run as due, so a reader who enables this gets their next scheduled
-- Sunday rather than a backfilled one.
ALTER TABLE "user_digest_preferences" ADD COLUMN "saved_weekly_last_sent_at" TIMESTAMP(3);
