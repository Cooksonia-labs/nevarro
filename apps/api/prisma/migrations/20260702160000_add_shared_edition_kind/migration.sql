-- AlterEnum
ALTER TYPE "NewsletterIssueKind" ADD VALUE IF NOT EXISTS 'SHARED';

-- AlterTable
ALTER TABLE "newsletter_issues"
  ADD COLUMN IF NOT EXISTS "shared_by_user_id" TEXT,
  ADD COLUMN IF NOT EXISTS "shared_note" TEXT;

-- AddForeignKey
ALTER TABLE "newsletter_issues"
  ADD CONSTRAINT "newsletter_issues_shared_by_user_id_fkey"
  FOREIGN KEY ("shared_by_user_id") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
