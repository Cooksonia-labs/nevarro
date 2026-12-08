-- CreateEnum
CREATE TYPE "UserPlan" AS ENUM ('FREE', 'PAID', 'GROUP');

-- AlterTable
ALTER TABLE "users" ADD COLUMN "plan" "UserPlan" NOT NULL DEFAULT 'FREE';
ALTER TABLE "users" ADD COLUMN "stripe_customer_id" TEXT;
ALTER TABLE "users" ADD COLUMN "stripe_sub_id" TEXT;
ALTER TABLE "users" ADD COLUMN "plan_status" TEXT;
ALTER TABLE "users" ADD COLUMN "current_period_end" TIMESTAMP(3);

-- CreateIndex
CREATE UNIQUE INDEX "users_stripe_customer_id_key" ON "users"("stripe_customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "users_stripe_sub_id_key" ON "users"("stripe_sub_id");
