-- Referral program (Task 7). Each user gets a shareable `referral_code`;
-- `referred_by` links the inviter; `paid_until` is the referral credit window
-- that unlocks Paid (see core/effective-plan.ts).

-- AlterTable: add the columns nullable first so existing rows are valid.
ALTER TABLE "users" ADD COLUMN "referral_code" TEXT;
ALTER TABLE "users" ADD COLUMN "referred_by" TEXT;
ALTER TABLE "users" ADD COLUMN "paid_until" TIMESTAMP(3);

-- Backfill existing rows with a unique code. The `id` is itself a unique cuid,
-- so reusing it guarantees uniqueness without generating cuids in SQL.
UPDATE "users" SET "referral_code" = "id" WHERE "referral_code" IS NULL;

-- Now that every row has a value, enforce not-null + uniqueness.
ALTER TABLE "users" ALTER COLUMN "referral_code" SET NOT NULL;
CREATE UNIQUE INDEX "users_referral_code_key" ON "users"("referral_code");
