-- The one-click subscribe state machine.
--
-- A NEW enum type, so this is safe inside Prisma's single-transaction wrapper.
-- (`ALTER TYPE ... ADD VALUE` would not be: a value added in a transaction
-- cannot be *used* in that same transaction, which is what broke
-- 20260901220000_signup_ladder_rungs and forced it into two files.)
CREATE TYPE "SubscribeState" AS ENUM (
  'REQUESTED',
  'RESOLVING',
  'SUBMITTING',
  'AWAITING_CONFIRMATION',
  'CONFIRMING',
  'VERIFYING',
  'ACTIVE',
  'RUNG_DOWN',
  'NEEDS_HUMAN',
  'LAPSED',
  'CANCELLED'
);

ALTER TABLE "subscriptions"
  ADD COLUMN "subscribe_state" "SubscribeState" NOT NULL DEFAULT 'REQUESTED',
  ADD COLUMN "subscribe_state_at" TIMESTAMP(3);

CREATE TABLE "subscription_events" (
  "id"              TEXT NOT NULL,
  "subscription_id" TEXT NOT NULL,
  "from_state"      "SubscribeState",
  "to_state"        "SubscribeState" NOT NULL,
  "reason"          TEXT NOT NULL,
  "rung"            INTEGER,
  "at"              TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "subscription_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "subscription_events_subscription_id_at_idx"
  ON "subscription_events" ("subscription_id", "at");

CREATE INDEX "subscriptions_subscribe_state_subscribe_state_at_idx"
  ON "subscriptions" ("subscribe_state", "subscribe_state_at");

ALTER TABLE "subscription_events"
  ADD CONSTRAINT "subscription_events_subscription_id_fkey"
  FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Backfill, by evidence rather than by the old label.
--
-- `provision_state = 'ACTIVE'` does NOT mean an edition was ever delivered. It
-- is set when a feed parsed, or when a signup API answered 2xx — neither of
-- which is the oracle. Copying it across would launder those guesses into the
-- one state that means "proven".
--
-- The single column in this schema that means "an email edition reached THIS
-- reader" is `newsletter_issues.delivered_to_user_id`, written only on the
-- per-source alias path. So:
--
--   ACTIVE      only where such a row exists for the subscription's sender
--   VERIFYING   provision-ACTIVE with no such row: signup believed done,
--               delivery not observed. Projects back to PENDING, i.e. the
--               reader would read "Connecting", which is what it is.
--   NEEDS_HUMAN provision FAILED
--   CANCELLED   provision CANCELLED
--   REQUESTED   PENDING / VERIFICATION_REQUIRED — the sweeper picks these up
--
-- Nothing reader-visible changes here: `provision_state` is untouched and the
-- UI still reads that column. The cutover is Task 6 (the oracle) and Task 8
-- (backfill by attempt), which own re-deriving these rows for real.
UPDATE "subscriptions" s
SET "subscribe_state" = CASE
  WHEN s."provision_state" = 'CANCELLED' THEN 'CANCELLED'::"SubscribeState"
  WHEN s."provision_state" = 'FAILED'    THEN 'NEEDS_HUMAN'::"SubscribeState"
  WHEN s."provision_state" = 'ACTIVE' AND EXISTS (
    SELECT 1 FROM "newsletter_issues" i
    WHERE i."sender_id" = s."sender_id"
      AND i."delivered_to_user_id" = s."user_id"
  ) THEN 'ACTIVE'::"SubscribeState"
  WHEN s."provision_state" = 'ACTIVE'    THEN 'VERIFYING'::"SubscribeState"
  ELSE 'REQUESTED'::"SubscribeState"
END,
-- Deliberately the *provisioning* timestamp, not now(). The sweeper ages rows
-- out of non-terminal states; stamping every legacy row with the migration time
-- would tell it a two-month-old stuck subscription had just been touched, and
-- it would wait the full window all over again before looking at it.
"subscribe_state_at" = s."provision_updated_at";

-- Seed the audit trail so no row's history begins with an unexplained value.
INSERT INTO "subscription_events" ("id", "subscription_id", "from_state", "to_state", "reason", "at")
SELECT
  'evt_bf_' || s."id",
  s."id",
  NULL,
  s."subscribe_state",
  'backfilled from provision_state=' || s."provision_state"::text
    || ' at migration 20260902040000',
  COALESCE(s."provision_updated_at", s."created_at")
FROM "subscriptions" s;
