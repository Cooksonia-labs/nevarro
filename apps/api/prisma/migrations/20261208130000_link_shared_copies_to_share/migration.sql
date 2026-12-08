-- Link each in-app shared copy to the share link it came from, so revoking the
-- link can retract the copies it delivered (SECURITY-REVIEW F-7).

-- AlterTable
ALTER TABLE "newsletter_issues" ADD COLUMN "via_share_id" TEXT;

-- CreateIndex
CREATE INDEX "newsletter_issues_via_share_id_idx" ON "newsletter_issues"("via_share_id");

-- AddForeignKey
ALTER TABLE "newsletter_issues" ADD CONSTRAINT "newsletter_issues_via_share_id_fkey" FOREIGN KEY ("via_share_id") REFERENCES "shares"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill. A copy carries the sharer and the original's storage object, so
-- the share it came from is the sharer's share of that edition. When the same
-- person shared the same edition more than once, take the latest share created
-- before the copy — the one that was live when it was sent. Copies whose share
-- cannot be found stay NULL and are simply not retractable, as before.
UPDATE "newsletter_issues" AS copy
SET "via_share_id" = (
  SELECT s."id"
  FROM "shares" AS s
  JOIN "newsletter_issues" AS original ON original."id" = s."issue_id"
  WHERE s."created_by_id" = copy."shared_by_user_id"
    AND original."html_storage_key" = copy."html_storage_key"
    AND s."created_at" <= copy."created_at"
  ORDER BY s."created_at" DESC
  LIMIT 1
)
WHERE copy."kind" = 'SHARED'
  AND copy."shared_by_user_id" IS NOT NULL
  AND copy."via_share_id" IS NULL;
