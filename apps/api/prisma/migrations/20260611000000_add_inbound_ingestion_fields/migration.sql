-- NewsletterSender: ingestion telemetry
ALTER TABLE "newsletter_senders" ADD COLUMN "last_seen_at" TIMESTAMP(3);
ALTER TABLE "newsletter_senders" ADD COLUMN "issue_count" INTEGER NOT NULL DEFAULT 0;

-- Subscription: per-issue linking + sender unsubscribe capabilities
ALTER TABLE "subscriptions" ADD COLUMN "last_issue_at" TIMESTAMP(3);
ALTER TABLE "subscriptions" ADD COLUMN "list_unsubscribe_http" TEXT;
ALTER TABLE "subscriptions" ADD COLUMN "list_unsubscribe_mailto" TEXT;
ALTER TABLE "subscriptions" ADD COLUMN "list_unsubscribe_post" BOOLEAN NOT NULL DEFAULT false;

-- NewsletterIssue: dedup + raw artifact pointer
ALTER TABLE "newsletter_issues" ADD COLUMN "content_hash" TEXT;
ALTER TABLE "newsletter_issues" ADD COLUMN "raw_storage_key" TEXT;
CREATE UNIQUE INDEX "newsletter_issues_content_hash_key" ON "newsletter_issues"("content_hash");

-- RawInboundEmail: detection outcome
ALTER TABLE "raw_inbound_emails" ADD COLUMN "classification" TEXT;
ALTER TABLE "raw_inbound_emails" ADD COLUMN "detection_score" INTEGER;
ALTER TABLE "raw_inbound_emails" ADD COLUMN "detection_signals" JSONB;
