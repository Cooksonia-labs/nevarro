-- Remove the Stripe billing integration.
--
-- Beta has no paid tier and no payment provider wired up, so this state has no
-- source of truth to be reconciled against. `users.plan` and `users.paid_until`
-- (the referral credit window) stay — they are the plan model, not billing.

DROP TABLE IF EXISTS "stripe_webhook_events";

ALTER TABLE "users" DROP COLUMN IF EXISTS "stripe_customer_id";
ALTER TABLE "users" DROP COLUMN IF EXISTS "stripe_sub_id";
ALTER TABLE "users" DROP COLUMN IF EXISTS "plan_status";
ALTER TABLE "users" DROP COLUMN IF EXISTS "current_period_end";
