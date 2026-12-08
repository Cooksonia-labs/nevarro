-- Dedupe table for Stripe webhook deliveries.
--
-- Stripe retries any non-2xx and gives no ordering guarantee, so the same
-- event id can arrive repeatedly. `id` IS Stripe's `event.id`; inserting it is
-- the dedupe, and a unique violation means "already processed".

-- CreateTable
CREATE TABLE "stripe_webhook_events" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "processed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stripe_webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "stripe_webhook_events_processed_at_idx" ON "stripe_webhook_events"("processed_at");
