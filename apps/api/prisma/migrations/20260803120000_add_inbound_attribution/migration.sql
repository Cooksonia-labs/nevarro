-- AlterTable
-- All nullable with no default: no table rewrite, and rows written by the
-- previous code stay valid (they simply carry no attribution).
--
-- No FK on `subscription_id` on purpose. This is an audit/attribution trail:
-- deleting a subscription must not cascade away the record that mail arrived,
-- and a raw payload that outlives its subscription is still evidence.
ALTER TABLE "raw_inbound_emails"
    ADD COLUMN "provider" TEXT,
    ADD COLUMN "delivered_to" TEXT,
    ADD COLUMN "subscription_id" TEXT,
    ADD COLUMN "auth_verdict" TEXT;

-- CreateIndex
CREATE INDEX "raw_inbound_emails_subscription_id_idx" ON "raw_inbound_emails" ("subscription_id");
