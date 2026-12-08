-- How much of an edition we actually hold, so no surface claims a read time
-- over a two-sentence stub.
--
-- Hand-written rather than taken from `prisma migrate diff`, for the reason
-- recorded in 20260905220000_ask_memory: the generated diff also wants to DROP
-- three indexes that earlier migrations created with raw SQL and that the
-- Prisma datamodel therefore cannot see —
-- `newsletter_senders_embedding_hnsw_cosine_idx`,
-- `user_interaction_vectors_vector_hnsw_cosine_idx` and `signup_recipes_rung_idx`.
-- Dropping the two HNSW indexes would quietly turn every CF / recommendation
-- similarity lookup into a sequential scan in production. Keep this file to the
-- objects this feature actually adds.

-- CreateEnum
CREATE TYPE "IssueBodyState" AS ENUM ('FEED_FULL', 'PENDING', 'HYDRATED', 'EXCERPT_ONLY');

-- AlterTable
ALTER TABLE "newsletter_issues"
  ADD COLUMN "body_state" "IssueBodyState" NOT NULL DEFAULT 'FEED_FULL',
  ADD COLUMN "hydrated_at" TIMESTAMP(3),
  ADD COLUMN "hydration_reason" TEXT;

-- CreateIndex
CREATE INDEX "newsletter_issues_body_state_received_at_idx"
  ON "newsletter_issues"("body_state", "received_at");

-- Backfill: existing excerpt-length rows are PENDING, not FEED_FULL.
--
-- This is the load-bearing statement in the file, and it is deliberately not
-- left to the column default. Defaulting every existing row to FEED_FULL would
-- assert that every stub already in the table is a complete edition — the exact
-- false claim this column exists to stop — and nothing would ever revisit them,
-- because hydration only enqueues rows it sees written.
--
-- 90 seconds is `EXCERPT_READ_SECONDS` (services/capability/service-state.ts).
-- Inlined as a literal because a migration cannot import it; if that constant
-- ever moves, this file is a historical record of what the threshold was on
-- 2026-09-07 and must NOT be edited to match.
--
-- `source_url IS NOT NULL` matters: a short body with no link is simply a short
-- edition. Marking those PENDING would strip their read time forever, since
-- hydration has nowhere to go and would settle them at EXCERPT_ONLY.
UPDATE "newsletter_issues"
   SET "body_state" = 'PENDING'
 WHERE "read_time_seconds" IS NOT NULL
   AND "read_time_seconds" < 90
   AND "source_url" IS NOT NULL;
