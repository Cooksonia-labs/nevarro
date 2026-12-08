-- Ask assistant: saved, grounded, cited chat over the user's newsletters.

-- CreateEnum
CREATE TYPE "AskMode" AS ENUM ('THIS_ISSUE', 'LIBRARY', 'DISCOVER');

-- CreateEnum
CREATE TYPE "AskMessageRole" AS ENUM ('USER', 'ASSISTANT');

-- CreateTable
CREATE TABLE "ask_conversations" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "mode" "AskMode" NOT NULL,
    "bound_issue_id" TEXT,
    "title" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ask_conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ask_messages" (
    "id" TEXT NOT NULL,
    "conversation_id" TEXT NOT NULL,
    "role" "AskMessageRole" NOT NULL,
    "content" TEXT NOT NULL,
    "citations" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ask_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ask_conversations_user_id_updated_at_idx" ON "ask_conversations" ("user_id", "updated_at" DESC);

-- CreateIndex
CREATE INDEX "ask_messages_conversation_id_created_at_idx" ON "ask_messages" ("conversation_id", "created_at");

-- AddForeignKey
ALTER TABLE "ask_conversations" ADD CONSTRAINT "ask_conversations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ask_messages" ADD CONSTRAINT "ask_messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "ask_conversations" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
