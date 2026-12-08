-- The one Stack a reader pins to the top of their Home.
--
-- A nullable FK on `users` rather than a boolean on `stacks`: pinning is the
-- reader's choice about their own Home, so a flag on the stack would broadcast
-- one reader's pin to everyone who saved that stack. It also makes "at most one
-- pinned stack per reader" a schema guarantee rather than a service invariant.
--
-- Nullable with no default, so no table rewrite and every existing account
-- starts with nothing pinned.
ALTER TABLE "users" ADD COLUMN "pinned_stack_id" TEXT;

-- CreateIndex
CREATE INDEX "users_pinned_stack_id_idx" ON "users" ("pinned_stack_id");

-- AddForeignKey
--
-- ON DELETE SET NULL, never CASCADE: deleting a stack must clear the pin, not
-- the account that pinned it.
ALTER TABLE "users" ADD CONSTRAINT "users_pinned_stack_id_fkey" FOREIGN KEY ("pinned_stack_id") REFERENCES "stacks" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
