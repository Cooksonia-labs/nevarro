-- Three-tier unsubscribe engine state machine
CREATE TYPE "UnsubState" AS ENUM ('NONE', 'PENDING', 'EMAIL_SENT', 'BROWSER_ATTEMPTED', 'UNSUBSCRIBED', 'MANUAL_REQUIRED');

ALTER TABLE "subscriptions" ADD COLUMN "unsub_state" "UnsubState" NOT NULL DEFAULT 'NONE';
ALTER TABLE "subscriptions" ADD COLUMN "unsub_updated_at" TIMESTAMP(3);
