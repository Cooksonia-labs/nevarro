-- CreateEnum
CREATE TYPE "FeedbackStatus" AS ENUM ('RECEIVED', 'PLANNED', 'SHIPPED', 'DECLINED');

-- AlterTable
ALTER TABLE "product_feedback" ADD COLUMN     "reply" TEXT,
ADD COLUMN     "replied_at" TIMESTAMP(3),
ADD COLUMN     "status" "FeedbackStatus" NOT NULL DEFAULT 'RECEIVED';

-- CreateIndex
CREATE INDEX "product_feedback_user_id_created_at_idx" ON "product_feedback"("user_id", "created_at");
