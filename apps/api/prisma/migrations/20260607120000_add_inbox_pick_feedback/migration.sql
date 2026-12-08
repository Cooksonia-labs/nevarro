-- CreateEnum
CREATE TYPE "InboxPickVerdict" AS ENUM ('UP', 'DOWN', 'DISMISS');

-- CreateTable
CREATE TABLE "inbox_pick_feedback" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "issue_id" TEXT NOT NULL,
    "verdict" "InboxPickVerdict" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inbox_pick_feedback_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "inbox_pick_feedback_user_id_idx" ON "inbox_pick_feedback"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "inbox_pick_feedback_user_id_issue_id_key" ON "inbox_pick_feedback"("user_id", "issue_id");

-- AddForeignKey
ALTER TABLE "inbox_pick_feedback" ADD CONSTRAINT "inbox_pick_feedback_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inbox_pick_feedback" ADD CONSTRAINT "inbox_pick_feedback_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "newsletter_issues"("id") ON DELETE CASCADE ON UPDATE CASCADE;
