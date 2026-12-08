-- F-1 (SECURITY-REVIEW.md): cross-tenant read of personalized editions.
--
-- `newsletter_issues` had no user column, so authorization for an edition was
-- "do you hold a subscription to its sender". That is right for master ingest,
-- where one row genuinely is the same publisher content for everyone. It is
-- wrong for the per-source alias path, where the publisher mails a copy
-- addressed to ONE reader — carrying their name, their referral code, and their
-- unique List-Unsubscribe / manage-preferences link. Because anyone may
-- subscribe to any sender by id, that made one reader's personalized copy
-- readable by every other reader of the same publication.
--
-- NULL keeps today's meaning: carried by Nevarro for everyone. Purely additive
-- and nullable, so no existing row changes behaviour when this deploys.
--
-- Backfilling historical alias deliveries is deliberately NOT done here.
-- `content_hash` is sha256(subject + fromEmail + date.toISOString()) computed in
-- Node (services/email/mime-parser.js:84), and reproducing JS's ISO-8601
-- formatting in SQL well enough to join on is the kind of thing that silently
-- matches zero rows and reports success. The backfill lives in
-- `scripts/backfill-delivered-to.ts`, which calls the real hash function and
-- prints what it changed.
ALTER TABLE "newsletter_issues"
  ADD COLUMN "delivered_to_user_id" TEXT;

ALTER TABLE "newsletter_issues"
  ADD CONSTRAINT "newsletter_issues_delivered_to_user_id_fkey"
  FOREIGN KEY ("delivered_to_user_id") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "newsletter_issues_delivered_to_user_id_idx"
  ON "newsletter_issues"("delivered_to_user_id");
