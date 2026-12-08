-- Where a signup came from. One row per account, written at registration.
--
-- HAND-WRITTEN, not `prisma migrate diff` output, and that is deliberate.
-- Running the diff against this schema also wants to:
--
--   DROP INDEX "newsletter_senders_embedding_hnsw_cosine_idx";
--   DROP INDEX "user_interaction_vectors_vector_hnsw_cosine_idx";
--   DROP INDEX "signup_recipes_rung_idx";
--
-- plus re-create eight foreign keys it has no reason to touch. Those three
-- indexes were created by raw SQL in earlier migrations, so Prisma's datamodel
-- cannot see them and reads them as drift to be removed. The two HNSW ones are
-- the pgvector indexes the recommender reads on every request; dropping them
-- would not fail anything, it would just make the queries slow and nobody would
-- know why. So this file contains only the new table.
--
-- The columns are narrow on purpose. No IP, no user agent, no full referrer, no
-- landing query string: attribution answers "which channel", and none of those
-- are needed to answer it. `landing_path` arrives with capability tokens already
-- redacted (`/s/<token>` -> `/s/[redacted]`) and the query string stripped, both
-- client-side and again in `registerUser`.

CREATE TABLE "signup_attribution" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "landing_path" TEXT,
    "referrer_host" TEXT,
    "utm_source" TEXT,
    "utm_medium" TEXT,
    "utm_campaign" TEXT,
    "utm_content" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "signup_attribution_pkey" PRIMARY KEY ("id")
);

-- One row per account.
CREATE UNIQUE INDEX "signup_attribution_user_id_key" ON "signup_attribution"("user_id");

-- The weekly report groups by channel over a date window; both columns it
-- filters and groups on are indexed so that stays a cheap query as rows accrue.
CREATE INDEX "signup_attribution_created_at_idx" ON "signup_attribution"("created_at");
CREATE INDEX "signup_attribution_referrer_host_idx" ON "signup_attribution"("referrer_host");

-- Cascade: attribution describes an account and has no meaning without it.
-- Account deletion is already advertised as irreversible and total, and leaving
-- an orphan row would keep a record of someone who asked to be forgotten.
ALTER TABLE "signup_attribution"
    ADD CONSTRAINT "signup_attribution_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
