-- CreateEnum
CREATE TYPE "SourceStatus" AS ENUM ('ACTIVE', 'UNVERIFIED', 'BLOCKED');

-- CreateTable
CREATE TABLE "newsletter_sources" (
    "id" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT,
    "website" TEXT,
    "signup_url" TEXT,
    "rss_url" TEXT,
    "platform" TEXT,
    "api_available" BOOLEAN NOT NULL DEFAULT false,
    "status" "SourceStatus" NOT NULL DEFAULT 'UNVERIFIED',
    "feed_checked_at" TIMESTAMP(3),
    "sender_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "newsletter_sources_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "newsletter_sources_domain_key" ON "newsletter_sources" ("domain");

-- CreateIndex
CREATE UNIQUE INDEX "newsletter_sources_sender_id_key" ON "newsletter_sources" ("sender_id");

-- CreateIndex
CREATE INDEX "newsletter_sources_category_idx" ON "newsletter_sources" ("category");

-- CreateIndex
CREATE INDEX "newsletter_sources_status_idx" ON "newsletter_sources" ("status");

-- AddForeignKey
ALTER TABLE "newsletter_sources" ADD CONSTRAINT "newsletter_sources_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "newsletter_senders" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AlterTable
-- Nullable with no default: no table rewrite, and existing subscriptions (which
-- arrive via ingestion, where only the sending identity is known) stay valid.
ALTER TABLE "subscriptions" ADD COLUMN "source_id" TEXT;

-- CreateIndex
CREATE INDEX "subscriptions_source_id_idx" ON "subscriptions" ("source_id");

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "newsletter_sources" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
