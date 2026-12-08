-- User-curated newsletter "Stacks": a named, ordered list of newsletters
-- ("My AI newsletter stack"). Personal curation now; shareable/social later
-- (the token + visibility columns ship up front so that needs no schema change).

-- CreateEnum
CREATE TYPE "StackVisibility" AS ENUM ('PRIVATE', 'UNLISTED', 'PUBLIC');

-- CreateTable
CREATE TABLE "stacks" (
    "id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "cover_emoji" TEXT,
    "visibility" "StackVisibility" NOT NULL DEFAULT 'PRIVATE',
    "token" TEXT NOT NULL,
    "item_count" INTEGER NOT NULL DEFAULT 0,
    "save_count" INTEGER NOT NULL DEFAULT 0,
    "view_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stacks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stack_items" (
    "id" TEXT NOT NULL,
    "stack_id" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "signup_url" TEXT,
    "platform" TEXT,
    "category" TEXT,
    "sender_id" TEXT,
    "note" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stack_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "stacks_token_key" ON "stacks"("token");

-- CreateIndex
CREATE INDEX "stacks_owner_id_idx" ON "stacks"("owner_id");

-- CreateIndex
CREATE INDEX "stacks_token_idx" ON "stacks"("token");

-- CreateIndex
CREATE INDEX "stack_items_stack_id_idx" ON "stack_items"("stack_id");

-- CreateIndex
CREATE UNIQUE INDEX "stack_items_stack_id_domain_key" ON "stack_items"("stack_id", "domain");

-- AddForeignKey
ALTER TABLE "stacks" ADD CONSTRAINT "stacks_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stack_items" ADD CONSTRAINT "stack_items_stack_id_fkey" FOREIGN KEY ("stack_id") REFERENCES "stacks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stack_items" ADD CONSTRAINT "stack_items_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "newsletter_senders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
