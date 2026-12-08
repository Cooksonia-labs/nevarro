-- CreateEnum
CREATE TYPE "InsightStatus" AS ENUM ('PENDING', 'READY', 'FAILED', 'SKIPPED');

-- CreateTable
CREATE TABLE "issue_insights" (
    "id" TEXT NOT NULL,
    "issue_id" TEXT NOT NULL,
    "status" "InsightStatus" NOT NULL DEFAULT 'PENDING',
    "headline" TEXT,
    "summary" TEXT NOT NULL DEFAULT '',
    "key_points" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "entities" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "action_items" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "category" TEXT,
    "importance_score" INTEGER,
    "model" TEXT,
    "prompt_version" INTEGER NOT NULL DEFAULT 1,
    "input_hash" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "detail" TEXT,
    "generated_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "issue_insights_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
-- One insight per edition: the uniqueness is the outer idempotency guard, so a
-- duplicate job can never pay for a second generation.
CREATE UNIQUE INDEX "issue_insights_issue_id_key" ON "issue_insights" ("issue_id");

-- CreateIndex
CREATE INDEX "issue_insights_status_idx" ON "issue_insights" ("status");

-- CreateIndex
CREATE INDEX "issue_insights_importance_score_idx" ON "issue_insights" ("importance_score" DESC);

-- AddForeignKey
ALTER TABLE "issue_insights" ADD CONSTRAINT "issue_insights_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "newsletter_issues" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
