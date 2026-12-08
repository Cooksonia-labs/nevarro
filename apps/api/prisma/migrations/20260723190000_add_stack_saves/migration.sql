-- Save/follow a public stack: the social signal behind the Explore ranking and
-- the "Saved stacks" shelf. Also index stacks by (visibility, save_count) for
-- the community browse query.

-- CreateTable
CREATE TABLE "stack_saves" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "stack_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stack_saves_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "stack_saves_stack_id_idx" ON "stack_saves"("stack_id");

-- CreateIndex
CREATE UNIQUE INDEX "stack_saves_user_id_stack_id_key" ON "stack_saves"("user_id", "stack_id");

-- CreateIndex
CREATE INDEX "stacks_visibility_save_count_idx" ON "stacks"("visibility", "save_count");

-- AddForeignKey
ALTER TABLE "stack_saves" ADD CONSTRAINT "stack_saves_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stack_saves" ADD CONSTRAINT "stack_saves_stack_id_fkey" FOREIGN KEY ("stack_id") REFERENCES "stacks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
