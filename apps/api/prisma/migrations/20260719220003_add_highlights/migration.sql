-- Reader highlights: a span of an issue's body a user marked, anchored by
-- character offsets into the rendered body text. Private per user; cascades
-- away with the user or the issue.
CREATE TABLE "highlights" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "issue_id" TEXT NOT NULL,
    "start_offset" INTEGER NOT NULL,
    "end_offset" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "highlights_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "highlights_user_id_issue_id_idx" ON "highlights" ("user_id", "issue_id");

ALTER TABLE "highlights" ADD CONSTRAINT "highlights_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "highlights" ADD CONSTRAINT "highlights_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "newsletter_issues" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
