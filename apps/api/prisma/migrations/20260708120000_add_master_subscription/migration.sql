-- CreateTable
CREATE TABLE "master_subscriptions" (
    "id" TEXT NOT NULL,
    "sender_id" TEXT NOT NULL,
    "sentinel_first_name" TEXT NOT NULL,
    "sentinel_last_name" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "subscribed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "master_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "master_subscriptions_sender_id_key" ON "master_subscriptions" ("sender_id");

-- AddForeignKey
ALTER TABLE "master_subscriptions" ADD CONSTRAINT "master_subscriptions_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "newsletter_senders" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
