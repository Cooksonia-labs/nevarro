-- Cumulative "Total saved by cancelling" ledger: one row per paid subscription
-- a user cancels through Nevarro (Task 6.3). One row per (user, sender) so the
-- unsubscribe cascade re-firing never double-counts.
CREATE TABLE "user_savings" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "sender_id" TEXT NOT NULL,
    "monthly_price_cents" INTEGER NOT NULL,
    "cancelled_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_savings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "user_savings_user_id_sender_id_key" ON "user_savings"("user_id", "sender_id");

CREATE INDEX "user_savings_user_id_idx" ON "user_savings"("user_id");

ALTER TABLE "user_savings" ADD CONSTRAINT "user_savings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
