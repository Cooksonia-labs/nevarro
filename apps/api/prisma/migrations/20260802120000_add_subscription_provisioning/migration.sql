-- CreateEnum
CREATE TYPE "ProvisionState" AS ENUM ('PENDING', 'VERIFICATION_REQUIRED', 'ACTIVE', 'FAILED', 'CANCELLED');

-- AlterTable
-- `provision_state` defaults to ACTIVE so every existing row is already correct:
-- a subscription that predates this column is one that has been delivering, and
-- no existing query changes meaning. A constant DEFAULT on PG11+ does not
-- rewrite the table.
ALTER TABLE "subscriptions"
    ADD COLUMN "provision_state" "ProvisionState" NOT NULL DEFAULT 'ACTIVE',
    ADD COLUMN "provision_detail" TEXT,
    ADD COLUMN "provision_updated_at" TIMESTAMP(3),
    ADD COLUMN "ingest_address" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_ingest_address_key" ON "subscriptions" ("ingest_address");

-- CreateIndex
CREATE INDEX "subscriptions_provision_state_idx" ON "subscriptions" ("provision_state");
