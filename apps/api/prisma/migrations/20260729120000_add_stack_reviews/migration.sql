-- CreateTable
CREATE TABLE "stack_reviews" (
    "id" TEXT NOT NULL,
    "stack_id" TEXT NOT NULL,
    "window_start" TIMESTAMP(3) NOT NULL,
    "topics" JSONB NOT NULL,
    "narrative" TEXT NOT NULL,
    "citations" JSONB NOT NULL,
    "edition_count" INTEGER NOT NULL DEFAULT 0,
    "generated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stack_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "stack_reviews_stack_id_idx" ON "stack_reviews"("stack_id");

-- CreateIndex
CREATE UNIQUE INDEX "stack_reviews_stack_id_window_start_key" ON "stack_reviews"("stack_id", "window_start");

-- AddForeignKey
ALTER TABLE "stack_reviews" ADD CONSTRAINT "stack_reviews_stack_id_fkey" FOREIGN KEY ("stack_id") REFERENCES "stacks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
