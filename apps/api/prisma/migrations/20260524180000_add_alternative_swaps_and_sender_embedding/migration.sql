-- Task 3.3: cancel suggestions / better-value alternatives.
-- Adds sender content embedding + cached avg-read-seconds for filtering,
-- plus a swap-event table that captures the dialog outcome (swapped,
-- unsubscribed, dismissed) so the ranker can learn from conversions.

-- Enum ---------------------------------------------------------------------

CREATE TYPE "AlternativeOutcome" AS ENUM ('SWAPPED', 'UNSUBSCRIBED', 'DISMISSED');

-- Sender: cached avg read seconds + content embedding ----------------------

ALTER TABLE "newsletter_senders"
  ADD COLUMN "avg_read_seconds" INTEGER,
  ADD COLUMN "embedding"        vector(512);

CREATE INDEX "newsletter_senders_category_idx"
  ON "newsletter_senders" ("category");

-- HNSW cosine index on the embedding so similarity lookups stay sub-ms once
-- ingestion starts populating the column. Built on a (mostly) empty column;
-- subsequent inserts maintain it incrementally.
CREATE INDEX "newsletter_senders_embedding_hnsw_cosine_idx"
  ON "newsletter_senders" USING hnsw ("embedding" vector_cosine_ops);

-- Alternative swap events --------------------------------------------------

CREATE TABLE "alternative_swap_events" (
  "id"             TEXT                 NOT NULL,
  "user_id"        TEXT                 NOT NULL,
  "from_sender_id" TEXT                 NOT NULL,
  "to_sender_id"   TEXT,
  "outcome"        "AlternativeOutcome" NOT NULL,
  "created_at"     TIMESTAMP(3)         NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "alternative_swap_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "alternative_swap_events_user_id_created_at_idx"
  ON "alternative_swap_events" ("user_id", "created_at");

CREATE INDEX "alternative_swap_events_from_sender_id_outcome_idx"
  ON "alternative_swap_events" ("from_sender_id", "outcome");

ALTER TABLE "alternative_swap_events"
  ADD CONSTRAINT "alternative_swap_events_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE;

ALTER TABLE "alternative_swap_events"
  ADD CONSTRAINT "alternative_swap_events_from_sender_id_fkey"
  FOREIGN KEY ("from_sender_id") REFERENCES "newsletter_senders" ("id") ON DELETE CASCADE;

ALTER TABLE "alternative_swap_events"
  ADD CONSTRAINT "alternative_swap_events_to_sender_id_fkey"
  FOREIGN KEY ("to_sender_id") REFERENCES "newsletter_senders" ("id") ON DELETE SET NULL;
