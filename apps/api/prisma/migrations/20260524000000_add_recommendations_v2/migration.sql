-- Recommendations v2: collaborative filtering, editorial picks, feedback loop.
-- pgvector extension is already enabled by the initial migration.

-- Enums --------------------------------------------------------------------

CREATE TYPE "RecommendationSignal" AS ENUM ('UP', 'DOWN');
CREATE TYPE "RecommenderVariant" AS ENUM ('CONTROL', 'CF_HEAVY', 'CONTENT_HEAVY');

-- User: A/B variant for the hybrid ranker -----------------------------------

ALTER TABLE "users"
  ADD COLUMN "recommender_variant" "RecommenderVariant" NOT NULL DEFAULT 'CONTROL';

-- Editorial picks -----------------------------------------------------------

CREATE TABLE "editorial_picks" (
  "id"            TEXT         NOT NULL,
  "sender_id"     TEXT         NOT NULL,
  "created_by_id" TEXT         NOT NULL,
  "blurb"         TEXT         NOT NULL,
  "is_active"     BOOLEAN      NOT NULL DEFAULT true,
  "position"      INTEGER      NOT NULL DEFAULT 0,
  "created_at"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at"    TIMESTAMP(3) NOT NULL,
  CONSTRAINT "editorial_picks_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "editorial_picks_is_active_position_idx"
  ON "editorial_picks" ("is_active", "position");

ALTER TABLE "editorial_picks"
  ADD CONSTRAINT "editorial_picks_sender_id_fkey"
  FOREIGN KEY ("sender_id") REFERENCES "newsletter_senders" ("id") ON DELETE CASCADE;

ALTER TABLE "editorial_picks"
  ADD CONSTRAINT "editorial_picks_created_by_id_fkey"
  FOREIGN KEY ("created_by_id") REFERENCES "users" ("id") ON DELETE CASCADE;

-- Recommendation feedback ---------------------------------------------------

CREATE TABLE "recommendation_feedback" (
  "id"         TEXT                   NOT NULL,
  "user_id"    TEXT                   NOT NULL,
  "sender_id"  TEXT                   NOT NULL,
  "signal"     "RecommendationSignal" NOT NULL,
  "created_at" TIMESTAMP(3)           NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "recommendation_feedback_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "recommendation_feedback_user_id_sender_id_key"
  ON "recommendation_feedback" ("user_id", "sender_id");

CREATE INDEX "recommendation_feedback_user_id_signal_idx"
  ON "recommendation_feedback" ("user_id", "signal");

ALTER TABLE "recommendation_feedback"
  ADD CONSTRAINT "recommendation_feedback_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE;

ALTER TABLE "recommendation_feedback"
  ADD CONSTRAINT "recommendation_feedback_sender_id_fkey"
  FOREIGN KEY ("sender_id") REFERENCES "newsletter_senders" ("id") ON DELETE CASCADE;

-- CF matrix state (single row) ----------------------------------------------

CREATE TABLE "cf_matrix_state" (
  "id"                INTEGER      NOT NULL DEFAULT 1,
  "version"           INTEGER      NOT NULL DEFAULT 0,
  "dimension"         INTEGER      NOT NULL DEFAULT 0,
  "sender_ids_by_idx" JSONB        NOT NULL,
  "built_at"          TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "cf_matrix_state_pkey" PRIMARY KEY ("id")
);

INSERT INTO "cf_matrix_state" ("id", "version", "dimension", "sender_ids_by_idx")
  VALUES (1, 0, 0, '[]'::jsonb);

-- User interaction vectors --------------------------------------------------

CREATE TABLE "user_interaction_vectors" (
  "user_id"        TEXT         NOT NULL,
  "matrix_version" INTEGER      NOT NULL,
  "vector"         vector(512)  NOT NULL,
  "updated_at"     TIMESTAMP(3) NOT NULL,
  CONSTRAINT "user_interaction_vectors_pkey" PRIMARY KEY ("user_id")
);

CREATE INDEX "user_interaction_vectors_matrix_version_idx"
  ON "user_interaction_vectors" ("matrix_version");

-- HNSW index on the embedding using cosine distance. Built on an empty
-- table, which is the cheap path; subsequent inserts incrementally
-- maintain the index.
CREATE INDEX "user_interaction_vectors_vector_hnsw_cosine_idx"
  ON "user_interaction_vectors" USING hnsw ("vector" vector_cosine_ops);

ALTER TABLE "user_interaction_vectors"
  ADD CONSTRAINT "user_interaction_vectors_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE;
