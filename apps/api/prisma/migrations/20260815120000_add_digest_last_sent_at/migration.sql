-- The digest had a full preference model, a scheduler helper, content builders
-- and an email template — and nothing that ever sent one. This column is the
-- idempotency key for the send job that closes that gap: a digest is due when
-- the most recent scheduled slot for the user's timezone is later than this.
--
-- Nullable with no default on purpose. NULL means "never sent", and the job
-- treats the first run as due, so existing users get their next scheduled
-- digest rather than a backfilled one.
ALTER TABLE "user_digest_preferences" ADD COLUMN "last_sent_at" TIMESTAMP(3);
