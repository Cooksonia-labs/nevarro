-- The durable half of "saved": an edition the reader deliberately kept.
-- A SAVED event is transient (deriveState returns the newest lifecycle event,
-- so a later archive silently un-saves), so keeping needs its own row.
CREATE TABLE "library_items" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "issue_id" TEXT NOT NULL,
    "added_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "library_items_pkey" PRIMARY KEY ("id")
);

-- Keeping something twice is the same as keeping it once.
CREATE UNIQUE INDEX "library_items_user_id_issue_id_key" ON "library_items"("user_id", "issue_id");

-- Backs the "newest kept first" shelf.
CREATE INDEX "library_items_user_id_added_at_idx" ON "library_items"("user_id", "added_at");

ALTER TABLE "library_items" ADD CONSTRAINT "library_items_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "library_items" ADD CONSTRAINT "library_items_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "newsletter_issues"("id") ON DELETE CASCADE ON UPDATE CASCADE;
