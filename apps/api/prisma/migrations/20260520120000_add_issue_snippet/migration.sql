-- AlterTable
ALTER TABLE "newsletter_issues" ADD COLUMN "snippet" TEXT;

-- CreateIndex
CREATE INDEX "newsletter_issues_received_at_id_desc_idx" ON "newsletter_issues" ("received_at" DESC, "id" DESC);
