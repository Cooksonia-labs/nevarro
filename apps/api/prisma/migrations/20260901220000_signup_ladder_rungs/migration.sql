-- The signup ladder: every publication lands on a rung, and a recipe is a guess
-- until a probe subscription produced real mail.

-- New service states. ASSISTED replaces the meaning of MANUAL — a CAPTCHA is a
-- request for a human, not an impossibility, and rung 4 provides one. MANUAL is
-- retained as a value so existing rows keep parsing.
--
-- Existing MANUAL rows are migrated in the NEXT migration, not here, and that
-- split is a Postgres requirement rather than a preference: a new enum value
-- cannot be USED in the same transaction that added it, and Prisma runs each
-- migration file in one transaction. Doing the UPDATE here would fail on deploy
-- and, because the API runs `prisma migrate deploy` on boot, would stop the API
-- booting at all.
ALTER TYPE "ServiceState" ADD VALUE IF NOT EXISTS 'ASSISTED';
ALTER TYPE "ServiceState" ADD VALUE IF NOT EXISTS 'ASSISTED_PAID';

ALTER TABLE "signup_recipes"
  ADD COLUMN IF NOT EXISTS "rung" INTEGER NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS "verified_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "verification_outcome" TEXT,
  ADD COLUMN IF NOT EXISTS "success_signal" JSONB;

-- A recipe flagged requiresHuman is rung 4 by definition.
UPDATE "signup_recipes" SET "rung" = 4 WHERE "requires_human" = true;

-- Backlog queries read serviceState; index the rung the same way.
CREATE INDEX IF NOT EXISTS "signup_recipes_rung_idx" ON "signup_recipes" ("rung");
