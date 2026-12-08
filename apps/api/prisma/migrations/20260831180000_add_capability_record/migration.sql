-- Publication capability record.
--
-- Half the catalog (125 of 245, measured 2026-08-31) has a thin or absent feed
-- AND no signup recipe, so a reader who subscribes gets nothing useful. Nothing
-- recorded that, and the feed was measured at subscribe time — while a user
-- waited — rather than at discovery.
--
-- Everything here is additive with a default, so existing rows keep today's
-- behaviour until the probe or the backfill fills them in. `UNKNOWN`/
-- `NEEDS_RECIPE` are the honest defaults for "not measured yet": the alternative
-- is a default that reads as a measurement nobody took.

CREATE TYPE "FeedState" AS ENUM ('UNKNOWN', 'NONE', 'THIN', 'FULL');
CREATE TYPE "PlatformSource" AS ENUM ('UNKNOWN', 'CATALOG', 'FINGERPRINT', 'MANUAL');
CREATE TYPE "ServiceState" AS ENUM ('SERVED_BY_FEED', 'SERVED_BY_SIGNUP', 'NEEDS_RECIPE', 'MANUAL');

ALTER TABLE "newsletter_sources"
  ADD COLUMN "platform_source"     "PlatformSource" NOT NULL DEFAULT 'UNKNOWN',
  ADD COLUMN "platform_evidence"   JSONB,
  ADD COLUMN "platform_checked_at" TIMESTAMP(3),
  ADD COLUMN "feed_state"          "FeedState" NOT NULL DEFAULT 'UNKNOWN',
  ADD COLUMN "feed_median_read_sec" INTEGER,
  ADD COLUMN "feed_item_count"     INTEGER,
  ADD COLUMN "feed_failure_reason" TEXT,
  ADD COLUMN "signup_last_success_at" TIMESTAMP(3),
  ADD COLUMN "signup_last_failure_at" TIMESTAMP(3),
  ADD COLUMN "signup_consecutive_failures" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "signup_last_outcome" TEXT,
  ADD COLUMN "service_state"       "ServiceState" NOT NULL DEFAULT 'NEEDS_RECIPE',
  ADD COLUMN "service_state_at"    TIMESTAMP(3),
  ADD COLUMN "probed_at"           TIMESTAMP(3),
  ADD COLUMN "probe_version"       INTEGER;

-- "What can we not serve, most popular first" is the question this record exists
-- to answer. Without this it is a full scan of the catalog.
CREATE INDEX "newsletter_sources_service_state_idx" ON "newsletter_sources"("service_state");
-- Backs "every publication on platform X" — how a newly-added recipe finds the
-- rows it just became able to serve.
CREATE INDEX "newsletter_sources_platform_idx" ON "newsletter_sources"("platform");

-- Signup recipes as data. Adding a platform is an INSERT here, not an edit to a
-- zod enum + a Python dict + a TypeScript Set.
CREATE TABLE "signup_recipes" (
  "id"        TEXT NOT NULL,
  "platform"  TEXT,
  "domain"    TEXT,
  "engine"    TEXT NOT NULL,
  "steps"     JSONB NOT NULL,
  "requires_human" BOOLEAN NOT NULL DEFAULT false,
  "double_opt_in"  BOOLEAN NOT NULL DEFAULT false,
  "last_success_at" TIMESTAMP(3),
  "last_failure_at" TIMESTAMP(3),
  "consecutive_failures" INTEGER NOT NULL DEFAULT 0,
  "enabled"   BOOLEAN NOT NULL DEFAULT true,
  "notes"     TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "signup_recipes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "signup_recipes_platform_key" ON "signup_recipes"("platform");
CREATE UNIQUE INDEX "signup_recipes_domain_key" ON "signup_recipes"("domain");

-- Exactly one scope. Enforced in the database because a row scoped to both, or
-- to neither, has no defined meaning and the lookup would silently pick one.
ALTER TABLE "signup_recipes"
  ADD CONSTRAINT "signup_recipes_one_scope"
  CHECK (("platform" IS NULL) <> ("domain" IS NULL));
