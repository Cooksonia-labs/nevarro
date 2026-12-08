-- The daily digest can fire when the day's mail has actually arrived, instead of
-- always waiting for a fixed clock time.
--
-- New columns rather than reuse. `send_hour`/`send_minute`/`timezone` are
-- projected into the weekly saved-issues schedule by `savedWeeklySchedule`, so
-- writing a deadline into them would silently move the weekly email too. The
-- weekly goes on reading those three and is untouched by this migration;
-- `timezone` stays shared on purpose, so there is still one clock to reason
-- about and one class of timezone bug.
--
-- Existing rows default to FIXED. A reader who chose "08:00, my time" chose it,
-- and moving them to a different moment because a feature shipped would change
-- the delivery time of live mail without being asked. Flipping the default for
-- existing readers is a product decision, deliberately left out of this
-- migration.
--
-- 22:30 is a backstop, not a preference: it always fires, so a publisher who
-- skips a day can never hold a reader's digest.
CREATE TYPE "DigestDailyMode" AS ENUM ('FIXED', 'WHEN_READY');

ALTER TABLE "user_digest_preferences"
  ADD COLUMN "daily_mode" "DigestDailyMode" NOT NULL DEFAULT 'FIXED',
  ADD COLUMN "daily_deadline_hour" INTEGER NOT NULL DEFAULT 22,
  ADD COLUMN "daily_deadline_minute" INTEGER NOT NULL DEFAULT 30;
