-- AlterTable
-- All nullable with no default: no table rewrite, and every row written by the
-- previous code stays valid (it simply carries no account and no message key).
--
-- No FK on `account_id`, matching the reasoning already recorded for
-- `subscription_id`: this is an audit/attribution trail, and deleting an
-- account must not cascade away the record that mail arrived.
ALTER TABLE "raw_inbound_emails"
    ADD COLUMN "account_id" TEXT,
    ADD COLUMN "message_key" TEXT;

-- CreateIndex
CREATE INDEX "raw_inbound_emails_account_id_idx" ON "raw_inbound_emails" ("account_id");

-- A partial index is unnecessary here: Postgres already treats NULLs as
-- distinct in a unique index, so the many rows with no usable Message-ID
-- (.eml imports, providers that drop the header) never collide with each other.
CREATE UNIQUE INDEX "raw_inbound_emails_message_key_key" ON "raw_inbound_emails" ("message_key");
