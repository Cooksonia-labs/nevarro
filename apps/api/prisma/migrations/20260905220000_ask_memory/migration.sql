-- Ask reader memory: durable facts distilled from a reader's own Ask turns.
--
-- Hand-written rather than taken from `prisma migrate diff`. The generated diff
-- also wanted to DROP three indexes that earlier migrations created with raw
-- SQL and that the Prisma datamodel therefore cannot see —
-- `newsletter_senders_embedding_hnsw_cosine_idx`,
-- `user_interaction_vectors_vector_hnsw_cosine_idx` and
-- `signup_recipes_rung_idx` — plus a round of unrelated foreign-key churn.
-- Dropping the two HNSW indexes would quietly turn every CF / recommendation
-- similarity lookup into a sequential scan in production. Keep this file to the
-- two objects the feature actually adds.

-- CreateEnum
CREATE TYPE "AskMemoryKind" AS ENUM ('CONTEXT', 'INTEREST', 'PREFERENCE');

-- AlterTable
ALTER TABLE "users" ADD COLUMN "ask_memory_distilled_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "ask_memories" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "kind" "AskMemoryKind" NOT NULL,
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "source_conversation_id" TEXT,
    "confirm_count" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ask_memories_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ask_memories_user_id_updated_at_idx" ON "ask_memories"("user_id", "updated_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "ask_memories_user_id_key_key" ON "ask_memories"("user_id", "key");

-- AddForeignKey
ALTER TABLE "ask_memories" ADD CONSTRAINT "ask_memories_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
