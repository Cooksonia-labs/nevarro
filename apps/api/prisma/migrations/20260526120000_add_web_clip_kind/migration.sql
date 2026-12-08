-- Task 3.7: browser extension web clipping.
-- Adds a `kind` discriminator to newsletter_issues so web clips and routed
-- newsletter issues live in the same table, plus optional clip metadata
-- (source_url, author, published_at) populated only for WEB_CLIP rows.

CREATE TYPE "NewsletterIssueKind" AS ENUM ('NEWSLETTER', 'WEB_CLIP');

ALTER TABLE "newsletter_issues"
  ADD COLUMN "kind"         "NewsletterIssueKind" NOT NULL DEFAULT 'NEWSLETTER',
  ADD COLUMN "source_url"   TEXT,
  ADD COLUMN "author"       TEXT,
  ADD COLUMN "published_at" TIMESTAMP(3);

CREATE INDEX "newsletter_issues_kind_received_at_idx"
  ON "newsletter_issues" ("kind", "received_at" DESC);
