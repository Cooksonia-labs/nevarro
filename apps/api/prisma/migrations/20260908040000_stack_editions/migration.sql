-- A stack row can now be one pinned edition, not only a publication.
--
-- Hand-written rather than generated: the shared dev database drifts against
-- any one branch, so `migrate dev` asks for a destructive reset. Every
-- statement here is additive or an index swap — no data is dropped.

-- CreateEnum
CREATE TYPE "StackItemKind" AS ENUM ('NEWSLETTER', 'EDITION');

-- AlterTable
ALTER TABLE "stack_items"
  ADD COLUMN "kind" "StackItemKind" NOT NULL DEFAULT 'NEWSLETTER',
  ADD COLUMN "issue_id" TEXT,
  ADD COLUMN "title" TEXT,
  ADD COLUMN "url" TEXT,
  ADD COLUMN "item_key" TEXT;

-- Backfill before the NOT NULL: every row that exists today is a newsletter,
-- and its identity within the stack is its domain — exactly what the unique
-- constraint being replaced below already enforced.
UPDATE "stack_items" SET "item_key" = "domain" WHERE "item_key" IS NULL;

ALTER TABLE "stack_items" ALTER COLUMN "item_key" SET NOT NULL;

-- Swap the identity key. `(stack_id, domain)` cannot survive editions: several
-- editions of one publication share a domain, so the second would be rejected.
DROP INDEX "stack_items_stack_id_domain_key";
CREATE UNIQUE INDEX "stack_items_stack_id_item_key_key" ON "stack_items"("stack_id", "item_key");
CREATE INDEX "stack_items_issue_id_idx" ON "stack_items"("issue_id");

-- SetNull, not Cascade: `title` and `url` are denormalized, so a row whose
-- issue is gone still reads and still links out.
ALTER TABLE "stack_items" ADD CONSTRAINT "stack_items_issue_id_fkey"
  FOREIGN KEY ("issue_id") REFERENCES "newsletter_issues"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
